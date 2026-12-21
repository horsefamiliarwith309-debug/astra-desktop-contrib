import { execFile } from 'node:child_process'
import { chmod, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, Conversation, LiveGuidanceStatus } from '../src/shared/types'
import { AstraProcess } from '../src/main/astra-process'
import { readAuth, runCli, supportsMoiCliGeneration } from '../src/main/cli'
import { delegatedAgentEnvironment, delegatedAgentToolPolicy, parseDelegatedAgents, readDelegatedAgents, saveDelegatedAgents } from '../src/main/delegated-agents'
import { interjectionIntent, isAdmittedConversationMessage, reconcileGuidance, releaseReturnedGuidance, releaseSettledGuidance, settleGuidance, submitGuidance, updateGuidance } from '../src/main/interjection'
import { createTaskWorkspace, nativeMoiLock, releaseTaskWorktree, seatbeltExecutable, taskSandbox } from '../src/main/task-workspace'

const execute = promisify(execFile)
const scratch: string[] = []
async function fixture() {
  const directory = await mkdtemp(path.join(tmpdir(), 'astra-delegated-task-'))
  scratch.push(directory)
  return directory
}

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(scratch.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('interjection intent', () => {
  const liveMessage = (status: LiveGuidanceStatus): ChatMessage => ({
    id: 'guidance-1',
    role: 'user',
    text: '补充：请保留现有测试',
    createdAt: '2026-12-07T00:00:00.000Z',
    tools: [],
    guidance: { turnId: 'turn-1', status },
  })

  it('settles local guidance separately from an attempt that may have reached the server', () => {
    const attempted = liveMessage('submitting')
    const waiting = { ...liveMessage('submitting'), id: 'guidance-2' }
    const conversation = { messages: [attempted, waiting] } as Conversation
    settleGuidance(conversation, 'turn-1', (message) => message === waiting)
    expect(attempted.guidance?.status).toBe('unconfirmed')
    expect(waiting).toMatchObject({ guidance: { status: 'returned' }, status: 'interrupted' })
  })

  it('recovers a blocked submission by retrying the earlier intent with its original ID and text', async () => {
    const prior = { ...liveMessage('unconfirmed'), text: '先保留测试' }
    const latest = { ...liveMessage('submitting'), id: 'later', text: '再运行测试' }
    const request = vi.fn()
      .mockRejectedValueOnce(new Error('pending receipt', { cause: { data: {
        attemptNotAdmitted: true, blockingIntentId: prior.id, runId: 'bound-run',
      } } }))
      .mockResolvedValueOnce({ intentId: prior.id, status: 'accepted_remote', runId: 'bound-run', eventIndex: 1 })
      .mockResolvedValueOnce({ intentId: latest.id, status: 'accepted_remote', runId: 'bound-run', eventIndex: 2 })
    const turn = { process: { request }, threadId: 'thread', turnId: 'turn-1' }

    await submitGuidance(turn, latest, [prior], () => true)
    expect(request.mock.calls.map(([, params]) => [params.intentId, params.text]))
      .toEqual([[latest.id, latest.text], [prior.id, prior.text], [latest.id, latest.text]])
    expect(prior.guidance?.status).toBe('accepted')
    expect(latest.guidance?.status).toBe('accepted')
  })

  it('keeps an earlier uncertain delivery when only its retry is proven unsent', async () => {
    const prior = liveMessage('unconfirmed')
    const latest = { ...liveMessage('submitting'), id: 'later' }
    const request = vi.fn()
      .mockRejectedValueOnce(new Error('blocked', { cause: { data: { attemptNotAdmitted: true, blockingIntentId: prior.id } } }))
      .mockRejectedValueOnce(new Error('retry not sent', { cause: { data: { code: 'guidance_not_sent' } } }))
    await submitGuidance({ process: { request }, threadId: 'thread', turnId: 'turn-1' }, latest, [prior], () => true)
    expect(request).toHaveBeenCalledTimes(2)
    expect(prior.guidance?.status).toBe('unconfirmed')
    const conversation = { messages: [prior, latest] }
    expect(releaseSettledGuidance(conversation, 'turn-1', 'completed', () => true)).toBe(false)
    expect(latest.guidance?.status).toBe('returned')
  })

  it('does not send later guidance ahead of a returned input', async () => {
    const prior = liveMessage('unconfirmed')
    const returned = { ...liveMessage('returned'), id: 'returned', status: 'interrupted' as const }
    const latest = { ...liveMessage('submitting'), id: 'later' }
    const request = vi.fn()
    await submitGuidance({ process: { request }, threadId: 'thread', turnId: 'turn-1' }, latest, [prior, returned], () => true)
    expect(request).not.toHaveBeenCalled()
    expect(latest.guidance?.status).toBe('returned')
  })

  it('keeps a returned input in place until later in-flight guidance is reconciled', () => {
    const prior = { ...liveMessage('returned'), status: 'interrupted' as const }
    const latest = { ...liveMessage('unconfirmed'), id: 'later' }
    const conversation = { messages: [prior, latest] }
    expect(releaseSettledGuidance(conversation, 'turn-1', 'completed', () => true)).toBe(false)
    expect(conversation.messages).toEqual([prior, latest])

    updateGuidance(latest, 'returned')
    expect(releaseSettledGuidance(conversation, 'turn-1', 'completed', () => true)).toBe(true)
    expect(conversation.messages.map(({ id, status }) => [id, status])).toEqual([[prior.id, 'queued'], [latest.id, 'queued']])
  })

  it('ignores older guidance when a replacement CLI process reuses the turn ID', () => {
    const old = liveMessage('unconfirmed')
    const current = { ...liveMessage('returned'), id: 'current', status: 'interrupted' as const }
    const conversation = { messages: [old, current] }
    expect(releaseSettledGuidance(conversation, 'turn-1', 'completed', (message) => message === current)).toBe(true)
    expect(old.guidance?.status).toBe('unconfirmed')
    expect(current).toMatchObject({ status: 'queued' })
  })

  it('keeps later guidance queued when retry proves the prior input was never admitted', async () => {
    const prior = liveMessage('unconfirmed')
    const latest = { ...liveMessage('submitting'), id: 'later' }
    const request = vi.fn()
      .mockRejectedValueOnce(new Error('blocked', { cause: { data: { attemptNotAdmitted: true, blockingIntentId: prior.id } } }))
      .mockRejectedValueOnce(new Error('not admitted', { cause: { data: { code: 'guidance_intent_not_admitted' } } }))
    await submitGuidance({ process: { request }, threadId: 'thread', turnId: 'turn-1' }, latest, [prior], () => true)
    expect(prior.guidance?.status).toBe('returned')
    expect(latest.guidance?.status).toBe('returned')
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('reconciles only a matching, consistent Run disposition', () => {
    const message = liveMessage('unconfirmed')
    const applied = {
      run_id: 'run', intent_id: message.id, delivery: 'guide_current_run', content: message.text,
      event_index: 3, type: 'user_intent_applied', status: 'applied',
    }
    const conflicting = { ...applied, event_index: 4, type: 'user_intent_returned', status: 'returned' }
    reconcileGuidance(message, 'run', [applied, conflicting])
    reconcileGuidance(message, 'other-run', [applied])
    expect(message.guidance?.status).toBe('unconfirmed')
    reconcileGuidance(message, 'run', [applied])
    expect(message.guidance?.status).toBe('applied')
  })

  it('guides the active turn for refinements and side questions and honors explicit control commands', () => {
    expect(interjectionIntent('补充：请保留原有测试', 'steer')).toBe('guide')
    expect(interjectionIntent('顺便问一下，改为何种策略比较好？', 'steer')).toBe('guide')
    expect(interjectionIntent('请立即停下！', 'steer')).toBe('stop')
    expect(interjectionIntent('请立即改为处理新方向', 'steer')).toBe('redirect')
    expect(interjectionIntent('新任务：准备下一版', 'steer')).toBe('replace')
    expect(interjectionIntent('停下', 'queue')).toBe('queue')
    expect(interjectionIntent('准备下一版', 'replace')).toBe('replace')
  })

  it('keeps applied guidance on the original turn without queueing a replacement', () => {
    const message = liveMessage('accepted')
    expect(updateGuidance(message, 'applied')).toBe(true)
    expect(message.status).toBe('completed')
    expect(releaseReturnedGuidance({ messages: [message] }, message, 'turn-1', 'completed')).toBe(false)
    expect(isAdmittedConversationMessage(message)).toBe(true)
  })

  it('releases conclusively returned guidance as one admissible follow-up', () => {
    const message = liveMessage('accepted')
    const queued: ChatMessage = { ...message, id: 'earlier-queued', guidance: undefined, status: 'queued' }
    const conversation = { messages: [message, queued] }
    updateGuidance(message, 'returned')
    expect(message.status).toBe('interrupted')
    expect(isAdmittedConversationMessage(message)).toBe(false)

    expect(releaseReturnedGuidance(conversation, message, 'turn-1', 'completed')).toBe(true)
    expect(conversation.messages).toEqual([queued, message])
    expect(message).toMatchObject({
      status: 'queued',
      queuedFollowUpToTurnId: 'turn-1',
      guidance: { turnId: 'turn-1', status: 'returned' },
    })
    expect(isAdmittedConversationMessage(message)).toBe(false)
    message.status = 'interrupted'
    expect(isAdmittedConversationMessage(message)).toBe(false)
    expect(releaseReturnedGuidance(conversation, message, 'turn-1', 'completed')).toBe(false)
    message.status = 'failed'
    expect(isAdmittedConversationMessage(message)).toBe(false)

    message.status = 'completed'
    expect(isAdmittedConversationMessage(message)).toBe(true)
    expect(releaseReturnedGuidance(conversation, message, 'turn-1', 'completed')).toBe(false)
    expect(message.status).toBe('completed')
  })

  it('allows a failed source turn to release returned guidance exactly once', () => {
    const message = liveMessage('accepted')
    const conversation = { messages: [message] }
    updateGuidance(message, 'returned')
    expect(releaseReturnedGuidance(conversation, message, 'turn-1', 'failed')).toBe(true)
    expect(message.status).toBe('queued')
    expect(releaseReturnedGuidance(conversation, message, 'turn-1', 'failed')).toBe(false)
    expect(message.status).toBe('queued')
  })

  it('does not restart returned or uncertain guidance after an explicit stop', () => {
    const returned = liveMessage('accepted')
    updateGuidance(returned, 'returned')
    expect(releaseReturnedGuidance({ messages: [returned] }, returned, 'turn-1', 'interrupted')).toBe(false)
    expect(returned.status).toBe('interrupted')

    const unconfirmed = liveMessage('unconfirmed')
    expect(releaseReturnedGuidance({ messages: [unconfirmed] }, unconfirmed, 'turn-1', 'completed')).toBe(false)
    expect(releaseReturnedGuidance({ messages: [unconfirmed] }, unconfirmed, 'turn-2', 'completed')).toBe(false)
  })
})

describe('scoped delegated Agent definitions', () => {
  const userDefinition = {
    id: 'reviewer', name: 'Reviewer', mode: 'read-only', prompt: 'Review the change.',
    enabled: true, allowDelegation: false, maxMinutes: 5,
  }
  const document = (...agents: object[]) => JSON.stringify({ version: 1, agents })

  it('discovers both scopes and preserves disabled project overrides', async () => {
    const root = await fixture()
    const project = path.join(root, 'project')
    await mkdir(project)
    await saveDelegatedAgents(root, project, 'user', document(userDefinition))
    await saveDelegatedAgents(root, project, 'project', document({ ...userDefinition, enabled: false }))
    const catalog = await readDelegatedAgents(root, project)
    expect(catalog.user[0]).toMatchObject({ enabled: true })
    expect(catalog.effective).toEqual([expect.objectContaining({ scope: 'project', enabled: false, id: 'reviewer' })])
    await saveDelegatedAgents(root, project, 'project', document())
    expect((await readDelegatedAgents(root, project)).effective[0]).toMatchObject({ scope: 'user', enabled: true })
  })

  it('rejects malformed definitions and refuses to overwrite a linked project file', async () => {
    expect(() => parseDelegatedAgents(document(userDefinition, userDefinition))).toThrow()
    expect(() => parseDelegatedAgents(document({ ...userDefinition, maxMinutes: 0 }))).toThrow()
    const root = await fixture()
    const project = path.join(root, 'project')
    const other = path.join(root, 'other')
    await mkdir(path.join(project, '.astra'), { recursive: true })
    await writeFile(other, 'canary')
    await symlink(other, path.join(project, '.astra', 'agents.json'))
    await expect(saveDelegatedAgents(root, project, 'project', document(userDefinition))).rejects.toThrow()
    expect(await readFile(other, 'utf8')).toBe('canary')
  })

  it('maps declarative time and round budgets to isolated CLI runtime limits', () => {
    const agent = { ...userDefinition, scope: 'user' as const, maxSteps: 7 }
    expect(delegatedAgentEnvironment(agent)).toEqual({
      ASTRA_TURN_TIMEOUT_S: '300',
      ASTRA_MAX_TURNS: '7',
      ASTRA_PLAN_SUBTASK_MAX_TURNS: '7',
    })
    expect(delegatedAgentEnvironment({ ...agent, maxSteps: undefined })).toEqual({ ASTRA_TURN_TIMEOUT_S: '300' })
    expect(delegatedAgentEnvironment(undefined)).toEqual({})
  })

  it('rejects invalid budgets and tool policies instead of silently dropping them', () => {
    for (const maxSteps of [0, -1, 1.5, 1001, '7']) {
      expect(() => parseDelegatedAgents(document({ ...userDefinition, maxSteps }))).toThrow()
    }
    expect(parseDelegatedAgents(document({ ...userDefinition, maxSteps: 7 }))[0].maxSteps).toBe(7)
    for (const allowedTools of ['read_file', ['read file'], ['read_file', 'READ_FILE'], Array(65).fill('read_file')]) {
      expect(() => parseDelegatedAgents(document({ ...userDefinition, allowedTools }))).toThrow()
    }
    expect(() => parseDelegatedAgents(document({ ...userDefinition, remoteAccess: 'sometimes' }))).toThrow(/远端访问策略/)
    expect(() => parseDelegatedAgents(document({ ...userDefinition, allowedTools: ['Web_Fetch'], remoteAccess: 'deny' })))
      .toThrow(/web_fetch/)
    expect(() => parseDelegatedAgents(document({ ...userDefinition, unsupportedPolicy: true }))).toThrow(/unsupportedPolicy/)
  })

  it('preserves exact tool allowlists and maps remote denial to CLI policy', () => {
    const agent = {
      ...userDefinition, scope: 'user' as const, allowedTools: ['read_file', 'grep'], remoteAccess: 'deny' as const,
    }
    expect(parseDelegatedAgents(document({
      ...userDefinition, allowedTools: agent.allowedTools, remoteAccess: agent.remoteAccess,
    }))[0]).toMatchObject({ allowedTools: ['read_file', 'grep'], remoteAccess: 'deny' })
    expect(delegatedAgentToolPolicy(agent)).toEqual({
      allowedTools: ['read_file', 'grep'], disallowedTools: ['web_fetch', 'web_search'],
    })
    expect(delegatedAgentToolPolicy({ ...agent, allowedTools: [] })).toMatchObject({ allowedTools: [] })
    expect(delegatedAgentToolPolicy({ ...agent, allowedTools: undefined, remoteAccess: 'allow' })).toEqual({})
    expect(delegatedAgentToolPolicy(undefined)).toEqual({})
  })
})

describe.skipIf(process.platform !== 'darwin')('isolated task workspaces with macOS Seatbelt', () => {
  it('starts parallel worktrees from HEAD, allows updates within each and denies writes outside them', async () => {
    const root = await fixture()
    const repo = path.join(root, 'source')
    const taskRoot = path.join(root, 'tasks')
    const outside = path.join(root, 'canary')
    await mkdir(repo)
    await runCli('git', ['init', '-q'], repo)
    await writeFile(path.join(repo, 'file.txt'), 'base')
    await runCli('git', ['add', 'file.txt'], repo)
    await runCli('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'base'], repo)
    await writeFile(path.join(repo, 'file.txt'), 'staged')
    await runCli('git', ['add', 'file.txt'], repo)
    await writeFile(path.join(repo, 'file.txt'), 'working')
    await writeFile(path.join(repo, 'untracked.txt'), 'user data')
    await writeFile(outside, 'canary')
    const first = randomUUID()
    const second = randomUUID()
    const [a, b] = await Promise.all([
      createTaskWorkspace(taskRoot, first, repo, 'worktree'),
      createTaskWorkspace(taskRoot, second, repo, 'worktree'),
    ])
    expect(a.branch).not.toBe(b.branch)
    expect(a.baseCommit).toBe(b.baseCommit)
    expect(await readFile(path.join(a.path, 'file.txt'), 'utf8')).toBe('base')
    expect(await readFile(path.join(b.path, 'file.txt'), 'utf8')).toBe('base')
    const start = async (id: string, workspace: typeof a, command: string, ...args: string[]) => {
      const sandbox = await taskSandbox(taskRoot, id, workspace)
      return execute(seatbeltExecutable, ['-p', sandbox.profile, '/bin/sh', '-c', command, 'task', ...args], {
        cwd: workspace.path, env: { ...process.env, ...sandbox.environment },
      })
    }
    await Promise.all([start(first, a, 'printf A > file.txt'), start(second, b, 'printf B > file.txt')])
    expect(await readFile(path.join(a.path, 'file.txt'), 'utf8')).toBe('A')
    expect(await readFile(path.join(b.path, 'file.txt'), 'utf8')).toBe('B')
    await symlink(outside, path.join(a.path, 'linked'))
    await expect(start(first, a, 'printf bad > linked')).rejects.toThrow(/Operation not permitted|Permission denied/)
    await expect(start(first, a, '/bin/sh -c \'printf bad > "$1"\' child "$1"', outside)).rejects.toThrow(/Operation not permitted|Permission denied/)
    await expect(start(first, a, 'printf bad > "$1"', path.join(b.path, 'file.txt'))).rejects.toThrow(/Operation not permitted|Permission denied/)
    const readerId = randomUUID()
    const shared = await createTaskWorkspace(taskRoot, readerId, repo, 'read-only')
    expect((await start(readerId, shared, 'cat file.txt')).stdout).toBe('working')
    await expect(start(readerId, shared, 'printf bad > file.txt')).rejects.toThrow(/Operation not permitted|Permission denied/)
    expect(await readFile(outside, 'utf8')).toBe('canary')
    expect(await readFile(path.join(repo, 'file.txt'), 'utf8')).toBe('working')
    expect(await readFile(path.join(repo, 'untracked.txt'), 'utf8')).toBe('user data')
    expect((await runCli('git', ['show', ':file.txt'], repo)).stdout).toBe('staged')
  })

  it('releases only the owned clean worktree and preserves its task commits and other checkouts', async () => {
    const root = await fixture()
    const repo = path.join(root, 'source')
    const taskRoot = path.join(root, 'tasks')
    await mkdir(repo)
    await runCli('git', ['init', '-q'], repo)
    await writeFile(path.join(repo, 'file.txt'), 'base')
    await writeFile(path.join(repo, '.gitignore'), 'cache/\n')
    await runCli('git', ['add', '.'], repo)
    const commit = (cwd: string) => runCli('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'fixture'], cwd)
    await commit(repo)

    const first = randomUUID()
    const second = randomUUID()
    const [a, b] = await Promise.all([
      createTaskWorkspace(taskRoot, first, repo, 'worktree'),
      createTaskWorkspace(taskRoot, second, repo, 'worktree'),
    ])
    await writeFile(path.join(a.path, 'file.txt'), 'task commit')
    await runCli('git', ['add', 'file.txt'], a.path)
    await commit(a.path)
    await mkdir(path.join(a.path, 'cache'))
    await writeFile(path.join(a.path, 'cache', 'artifact'), 'local result')
    await expect(releaseTaskWorktree(taskRoot, first, a)).rejects.toThrow('未提交或本地文件')
    await expect(releaseTaskWorktree(taskRoot, second, a)).rejects.toThrow('不属于该协作任务')
    expect(await readFile(path.join(a.path, 'cache', 'artifact'), 'utf8')).toBe('local result')
    await rm(path.join(a.path, 'cache'), { recursive: true })

    await releaseTaskWorktree(taskRoot, first, a)
    await releaseTaskWorktree(taskRoot, first, a)
    await expect(readFile(path.join(a.path, 'file.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect((await runCli('git', ['show', `${a.branch}:file.txt`], repo)).stdout).toBe('task commit')
    expect(await readFile(path.join(b.path, 'file.txt'), 'utf8')).toBe('base')
    expect(await readFile(path.join(repo, 'file.txt'), 'utf8')).toBe('base')
    await releaseTaskWorktree(taskRoot, second, b)
    expect((await runCli('git', ['branch', '--list', b.branch!], repo)).stdout.trim()).toBe('')
  })

  it('keeps the selected source subdirectory even if it exists only in the working copy', async () => {
    const root = await fixture()
    const repo = path.join(root, 'source')
    const taskRoot = path.join(root, 'tasks')
    const subdir = path.join(repo, 'untracked', 'module')
    await mkdir(subdir, { recursive: true })
    await runCli('git', ['init', '-q'], repo)
    await writeFile(path.join(repo, 'file.txt'), 'base')
    await runCli('git', ['add', '.'], repo)
    await runCli('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'base'], repo)
    await writeFile(path.join(subdir, 'private.txt'), 'user work')
    const id = randomUUID()
    const isolated = await createTaskWorkspace(taskRoot, id, subdir, 'worktree')
    expect(isolated.path).toBe(path.join(isolated.checkout!, 'untracked', 'module'))
    await expect(readFile(path.join(isolated.path, 'private.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(path.join(subdir, 'private.txt'), 'utf8')).toBe('user work')
    await expect(createTaskWorkspace(taskRoot, randomUUID(), root, 'worktree')).rejects.toThrow('需要 Git 工作区')
  })

  it('refuses to release a checkout under the configured Codex worktree directory', async () => {
    const root = await fixture()
    const repo = path.join(root, 'source')
    const codex = path.join(root, 'codex')
    const tasks = path.join(codex, 'worktrees', 'active', 'tasks')
    await mkdir(repo)
    await runCli('git', ['init', '-q'], repo)
    await runCli('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', 'commit', '--allow-empty', '-qm', 'base'], repo)
    vi.stubEnv('CODEX_HOME', codex)
    const id = randomUUID()
    const isolated = await createTaskWorkspace(tasks, id, repo, 'worktree')
    await expect(releaseTaskWorktree(tasks, id, isolated)).rejects.toThrow('不属于该协作任务')
    expect((await runCli('git', ['worktree', 'list', '--porcelain'], repo)).stdout).toContain(isolated.checkout)
  })
})

const installedCli = process.env.ASTRA_QA_REAL_CLI
it('distinguishes missing, linked and over-permissive MOI files without exposing the root', async () => {
  const root = await fixture()
  vi.stubEnv('MOI_AUTH_DIR', root)
  const credentials = path.join(root, 'auth.json')
  const lock = path.join(root, 'auth.lock')
  await expect(nativeMoiLock()).rejects.toThrow(/\$MOI_AUTH_DIR\/auth\.json.*ENOENT/)
  await writeFile(lock, '', { mode: 0o600 })
  await symlink(lock, credentials)
  await expect(nativeMoiLock()).rejects.toThrow(/auth\.json.*ELOOP/)
  await rm(credentials)
  await writeFile(credentials, '{}', { mode: 0o600 })
  await chmod(credentials, 0o644)
  await expect(nativeMoiLock()).rejects.toThrow(/auth\.json.*权限过宽/)
  await chmod(credentials, 0o600)
  await expect(nativeMoiLock()).resolves.toBe(path.join(await realpath(root), 'auth.lock'))
  const currentUid = process.geteuid!()
  const uid = vi.spyOn(process, 'geteuid').mockReturnValueOnce(currentUid).mockReturnValueOnce(currentUid + 1)
  try {
    await expect(nativeMoiLock()).rejects.toThrow(/auth\.json.*不属于当前用户/)
  } finally {
    uid.mockRestore()
  }
})

it.skipIf(process.platform !== 'darwin' || !installedCli)('initializes two real scoped CLI processes using the parent MOI identity', async () => {
  const root = await fixture()
  const authRoot = path.join(root, 'moi')
  await mkdir(authRoot, { mode: 0o700 })
  const issuer = 'http://127.0.0.1:9'
  const base = `${issuer}/protocol/openid-connect`
  const environment = {
    issuer, astra_url: issuer, moi_url: issuer, authorization_endpoint: `${base}/auth`,
    token_endpoint: `${base}/token`, revocation_endpoint: `${base}/revoke`, jwks_uri: `${base}/certs`,
  }
  const key = createHash('sha256').update(`${issuer}\0${issuer}\0${issuer}\0`).digest('hex')
  const session = {
    environment, generation: randomUUID(), subject: 'fixture', session_id: 'fixture',
    astra_user_id: 'fixture', moi_principal_id: 'fixture', catalog_user_id: 'fixture',
    access_token: 'synthetic-access', refresh_token: 'synthetic-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600,
    workspace_id: null, role_id: null,
  }
  const authFile = path.join(authRoot, 'auth.json')
  const fixtureBody = JSON.stringify({ version: 1, active: key, sessions: { [key]: session } })
  await writeFile(authFile, fixtureBody, { mode: 0o600 })
  vi.stubEnv('MOI_AUTH_DIR', authRoot)
  vi.stubEnv('ASTRA_LOCAL_STATE_ROOT', path.join(root, 'parent-state'))
  vi.stubEnv('ASTRA_CLI_CREDENTIALS_DIR', path.join(root, 'legacy'))
  vi.stubEnv('ASTRA_ACCESS_TOKEN', undefined)
  const parent = await readAuth(installedCli!)
  expect(parent).toMatchObject({ state: 'signed_in', session: { subject: session.subject, generation: session.generation } })
  const generationSupported = await supportsMoiCliGeneration(installedCli!)
  for (let attempt = 0; attempt < 2; attempt++) {
    const id = randomUUID()
    const taskRoot = path.join(root, 'tasks')
    const workspace = await createTaskWorkspace(taskRoot, id, root, 'read-only')
    const sandbox = await taskSandbox(taskRoot, id, workspace, installedCli, true)
    const child = new AstraProcess(sandbox.executable!, root, 'fixture-model', undefined, [], {
      moiSession: { ...parent.session!, generationSupported }, environment: sandbox.environment, sandboxProfile: sandbox.profile,
    })
    try {
      await child.start()
    } finally {
      await child.stop()
    }
  }
  expect(await readFile(authFile, 'utf8')).toBe(fixtureBody)
}, 15_000)

it.skipIf(process.platform !== 'darwin' || !installedCli)('initializes the installed Astra CLI under the production task profile', async () => {
  const root = await fixture()
  const credentials = path.join(root, 'credentials')
  await mkdir(credentials)
  await writeFile(path.join(credentials, 'credentials.json'), '{"profiles":{}}')
  await writeFile(path.join(credentials, 'credentials.json.lock'), '')
  vi.stubEnv('ASTRA_CLI_CREDENTIALS_DIR', credentials)
  const id = randomUUID()
  const taskRoot = path.join(root, 'tasks')
  const workspace = await createTaskWorkspace(taskRoot, id, root, 'read-only')
  const sandbox = await taskSandbox(taskRoot, id, workspace, installedCli)
  const { spawn } = await import('node:child_process')
  const child = spawn(seatbeltExecutable, ['-p', sandbox.profile, sandbox.executable!, '--api-url', 'http://127.0.0.1:9', '--model', 'test-model', 'serve', 'stdio'], {
    cwd: workspace.path,
    env: { ...process.env, ...sandbox.environment, ASTRA_ACCESS_TOKEN: 'fixture-only', MOI_AUTH_DIR: credentials },
  })
  const result = new Promise<string>((resolve, reject) => {
    let stdout = ''
    child.on('error', reject)
    child.stdout.on('data', (data) => { stdout += String(data) })
    child.on('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(`Astra exited with code ${code}`)))
  })
  child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n')
  expect(JSON.parse((await result).trim())).toMatchObject({ id: 1, result: { serverInfo: {} } })
})
