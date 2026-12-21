import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import type { AgentReviewRecord } from '../src/shared/types'
import { AgentReviewService, agentReviewArgs, extractAgentReviewDiff, parseAgentReviewOutput } from '../src/main/agent-review'

const execute = promisify(execFile)
const fixture = fileURLToPath(new URL('./fixtures/fake-agent-review-cli.mjs', import.meta.url))
const git = (cwd: string, args: string[]) => execute('git', ['-C', cwd, ...args])

describe('desktop Agent Review', () => {
  let root = ''
  let repo = ''
  let service: AgentReviewService
  let persisted: AgentReviewRecord[] = []

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'astra-agent-review-'))
    repo = path.join(root, 'repo')
    await mkdir(repo, { recursive: true })
    await execute('git', ['init', '--quiet', repo])
    await git(repo, ['config', 'user.name', 'Review Fixture'])
    await git(repo, ['config', 'user.email', 'review@example.invalid'])
    await writeFile(path.join(repo, 'auth.js'), "export function isAdmin(user) {\n  return user.role === 'admin'\n}\n")
    await git(repo, ['add', '.'])
    await git(repo, ['commit', '--quiet', '-m', 'Initial'])
    await writeFile(path.join(repo, 'auth.js'), "export function isAdmin(user) {\n  return user.role = 'admin'\n}\n")
    persisted = []
    service = new AgentReviewService(path.join(root, 'reviews'), async (reviews) => {
      persisted = structuredClone(reviews)
    })
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  function start(input: Parameters<AgentReviewService['start']>[0], behavior = 'findings') {
    return service.start(input, {
      workspacePath: repo,
      executable: process.execPath,
      cliVersion: 'fixture-1',
      argsPrefix: [fixture],
      environment: { ASTRA_FAKE_REVIEW_BEHAVIOR: behavior },
    })
  }

  it('runs the real CLI command, preserves Diff checkpoints, parses and locates findings', async () => {
    const running = await start({ workspaceId: 'workspace', workId: 'work-1', scope: { kind: 'working' } })
    expect(running.status).toBe('running')
    expect(running.command.slice(-2)).toEqual(['review', 'working'])
    await service.whenSettled(running.id)
    const review = service.get(running.id)
    expect(review).toMatchObject({ status: 'completed', outcome: 'findings', verdict: 'needs_changes', workId: 'work-1' })
    expect(review.findings.map((finding) => finding.severity)).toEqual(['high', 'low'])
    expect(review.findings[0]).toMatchObject({ filePath: 'auth.js', line: 2, state: 'open' })
    expect(review.before.sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(review.after?.sha256).toBe(review.before.sha256)
    expect(await readFile(review.before.patchPath, 'utf8')).toContain("return user.role = 'admin'")
    const excerpt = await service.readDiff(review.id, review.findings[0].id)
    expect(excerpt).toMatchObject({ filePath: 'auth.js', line: 2, lineFound: true })
    expect(excerpt.patch.split('\n')[excerpt.targetIndex!]).toContain("return user.role = 'admin'")
    expect(persisted.find((item) => item.id === review.id)?.outcome).toBe('findings')

    await service.accept(review.id)
    expect(service.get(review.id).acceptedAt).toBeTruthy()
    await service.markFindingDispatched(review.id, 'finding-1', { conversationId: 'chat-1', prompt: 'Fix auth.js:2 and test it.' })
    expect(service.get(review.id).findings[0]).toMatchObject({ state: 'dispatched', dispatch: { conversationId: 'chat-1' } })
  })

  it('links a reverification to the original finding without treating no findings as human acceptance', async () => {
    const initial = await start({ workspaceId: 'workspace', scope: { kind: 'working' } })
    await service.whenSettled(initial.id)
    await service.markFindingDispatched(initial.id, 'finding-1', { conversationId: 'chat-1', prompt: 'Fix the assignment.' })
    await writeFile(path.join(repo, 'auth.js'), "export function isAdmin(user) {\n  return user.role === 'admin'\n}\n")
    const followup = await start({
      workspaceId: 'workspace', scope: { kind: 'working' }, parentReviewId: initial.id, findingId: 'finding-1',
    }, 'no_findings')
    await service.whenSettled(followup.id)
    expect(service.get(followup.id)).toMatchObject({ kind: 'reverification', status: 'completed', outcome: 'no_findings' })
    expect(service.get(followup.id).acceptedAt).toBeUndefined()
    expect(service.get(followup.id).before.patchPath).not.toBe(service.get(initial.id).before.patchPath)
    expect(service.get(initial.id).findings[0]).toMatchObject({ state: 'rechecked', verification: { reviewId: followup.id, outcome: 'no_findings' } })
  })

  it('keeps failure and cancellation distinct from no findings and rejects acceptance', async () => {
    const failed = await start({ workspaceId: 'workspace', scope: { kind: 'head' } }, 'failure')
    await service.whenSettled(failed.id)
    expect(service.get(failed.id)).toMatchObject({ status: 'failed', outcome: 'failed', findings: [] })
    expect(service.get(failed.id).rawOutput).toContain('approval channel unavailable')
    await expect(service.accept(failed.id)).rejects.toThrow('只有实际完成')

    const cancelled = await start({ workspaceId: 'workspace', scope: { kind: 'head' } }, 'slow')
    await service.cancel(cancelled.id)
    await service.whenSettled(cancelled.id)
    expect(service.get(cancelled.id)).toMatchObject({ status: 'cancelled', outcome: 'cancelled', findings: [] })
    expect(service.get(cancelled.id).acceptedAt).toBeUndefined()
    await expect(service.accept(cancelled.id)).rejects.toThrow('只有实际完成')
  })

  it('marks an interrupted running record as unconfirmed after restart', async () => {
    const running = await start({ workspaceId: 'workspace', scope: { kind: 'head' } }, 'slow')
    const checkpoint = service.get(running.id).before
    await service.cancel(running.id)
    await service.whenSettled(running.id)
    const restored = new AgentReviewService(path.join(root, 'reviews'), async (reviews) => { persisted = structuredClone(reviews) })
    await restored.restore([{ ...service.get(running.id), status: 'running', outcome: 'pending', before: checkpoint }])
    expect(restored.get(running.id)).toMatchObject({ status: 'failed', outcome: 'failed' })
    expect(restored.get(running.id).error).toContain('无法确认')
  })

  it('validates revision arguments and preserves unstructured completed output', () => {
    expect(agentReviewArgs({ kind: 'revision', target: 'HEAD~2' })).toEqual(['review', 'rev', 'HEAD~2'])
    expect(() => agentReviewArgs({ kind: 'revision', target: ' ' })).toThrow('revision')
    const parsed = parseAgentReviewOutput('Review finished without a verdict.')
    expect(parsed).toMatchObject({ outcome: 'unstructured', verdict: 'unavailable', findings: [] })
    const noFindings = parseAgentReviewOutput('No findings.\nVerdict: LGTM — actual scope reviewed.')
    expect(noFindings.outcome).toBe('no_findings')
  })

  it('returns a bounded Diff excerpt when no exact file or line is available', () => {
    const excerpt = extractAgentReviewDiff('diff --git a/a.ts b/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new\n', 'a.ts', 99)
    expect(excerpt.lineFound).toBe(false)
    expect(excerpt.patch).toContain('+new')
  })
})
