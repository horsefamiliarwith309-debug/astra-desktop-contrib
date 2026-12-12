import { mkdtemp, realpath, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { DelegatedTaskWorkspace, TaskDelivery, TaskDeliveryRequest } from '@shared/types'
import { runCli } from './cli'

const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

function git(directory: string, ...args: string[]) {
  return runCli('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'rerere.enabled=false',
    '-c', 'commit.gpgSign=false', ...args], directory, 30_000).then(({ stdout }) => stdout)
}

export async function taskCheckoutHead(workspace: DelegatedTaskWorkspace | undefined): Promise<string | undefined> {
  if (workspace?.mode !== 'worktree' || !workspace.checkout) return undefined
  return (await git(workspace.checkout, 'rev-parse', 'HEAD').catch(() => '')).trim() || undefined
}

type Context = {
  workspace: DelegatedTaskWorkspace
  sourceId: string
  targetPath: string
  from?: string
  through?: string
  allowLegacy: boolean
}

async function inspect(context: Context) {
  const { workspace, sourceId } = context
  if (workspace.mode !== 'worktree' || workspace.branch !== `astra/task-${sourceId}`
    || !workspace.repositoryRoot || !workspace.baseCommit || !oid.test(workspace.baseCommit)) {
    throw new Error('此协作任务没有可接收的 Git 分支。')
  }
  const target = await realpath(context.targetPath).catch(() => '')
  const targetRoot = target ? await git(target, 'rev-parse', '--show-toplevel').then((value) => realpath(value.trim()), () => '') : ''
  const repository = await realpath(workspace.repositoryRoot).catch(() => '')
  const targetCommon = targetRoot ? await git(targetRoot, 'rev-parse', '--path-format=absolute', '--git-common-dir').then((value) => realpath(value.trim()), () => '') : ''
  const sourceCommon = repository ? await git(repository, 'rev-parse', '--path-format=absolute', '--git-common-dir').then((value) => realpath(value.trim()), () => '') : ''
  if (!targetRoot || !sourceCommon || targetCommon !== sourceCommon || targetRoot === workspace.checkout) {
    throw new Error('原工作区已移动或不属于同一个 Git 仓库。')
  }
  const sourceRef = `refs/heads/${workspace.branch}`
  const branch = (await git(targetRoot, 'symbolic-ref', '--quiet', 'HEAD').catch(() => '')).trim()
  if (!branch || branch === sourceRef) throw new Error('请先在目标工作区检出要接收改动的分支。')
  const [targetHead, sourceHead, status] = await Promise.all([
    git(targetRoot, 'rev-parse', 'HEAD').then((value) => value.trim()),
    git(targetRoot, 'rev-parse', '--verify', sourceRef).then((value) => value.trim(), () => ''),
    git(targetRoot, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none'),
  ])
  if (!oid.test(sourceHead)) throw new Error('子任务的来源分支已不可用。')
  const start = context.from ?? (context.allowLegacy ? workspace.baseCommit : '')
  const end = context.through ?? (context.allowLegacy ? sourceHead : '')
  if (!oid.test(start) || !oid.test(end)) throw new Error('无法确认此任务的提交范围。')
  await Promise.all([
    git(targetRoot, 'merge-base', '--is-ancestor', workspace.baseCommit, start),
    git(targetRoot, 'merge-base', '--is-ancestor', start, end),
    git(targetRoot, 'merge-base', '--is-ancestor', end, sourceHead),
  ]).catch(() => { throw new Error('来源分支历史已变更，无法确认任务的提交范围。') })
  const dirty = status.split('\0').filter(Boolean).map((value) => value.slice(3))
  const gitStates = ['CHERRY_PICK_HEAD', 'MERGE_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']
  const operation = await Promise.all(gitStates.map(async (name) => {
    const file = (await git(targetRoot, 'rev-parse', '--path-format=absolute', '--git-path', name)).trim()
    return realpath(file).then(() => name, () => '')
  }))
  return { targetRoot, targetHead, sourceHead, branch, dirty, busy: operation.some(Boolean), start, end }
}

export async function taskDelivery(context: Context): Promise<TaskDelivery> {
  const details = await inspect(context)
  const { targetRoot, targetHead, sourceHead, branch, dirty, busy, start, end } = details
  const range = `${start}..${end}`
  const output = await git(targetRoot, 'log', '--reverse', '--topo-order', '--max-count=201', '--format=%H%x00%P%x00%s', range)
  const candidates = output.trimEnd().split('\n').filter(Boolean).map((line) => {
    const [id, parents, subject] = line.split('\0')
    return { id, subject, merge: parents.split(' ').length !== 1 }
  })
  if (candidates.length > 200) throw new Error('该任务的提交超过可预览范围。')
  const common = (await git(targetRoot, 'merge-base', start, targetHead)).trim()
  const received = await git(targetRoot, 'log', '--format=%B', '--grep=(cherry picked from commit ', '--fixed-strings', `${common}..${targetHead}`)
  const receivedIds = new Set([...received.matchAll(/^\(cherry picked from commit ([a-f0-9]+)\)$/gm)].map((match) => match[1]))
  const commits = await Promise.all(candidates.map(async ({ id, subject, merge }) => ({
    id, subject, merge, received: receivedIds.has(id)
      || await git(targetRoot, 'merge-base', '--is-ancestor', id, targetHead).then(() => true, () => false),
  })))
  return { targetRoot, targetHead, sourceHead, targetBranch: branch.replace(/^refs\/heads\//, ''), sourceBranch: context.workspace.branch!, dirty, busy, commits }
}

export async function taskDeliveryDiff(context: Context, id: string): Promise<string> {
  const { targetRoot, commits } = await taskDelivery(context)
  if (typeof id !== 'string' || !commits.some((commit) => commit.id === id && !commit.merge)) throw new Error('提交不在此任务的可接收范围内。')
  return git(targetRoot, 'show', '--format=', '--stat', '--patch', '--no-ext-diff', '--no-textconv', id, '--')
    .catch(() => { throw new Error('无法读取此提交的 Diff。') })
}

export async function receiveTaskDelivery(context: Context, request: TaskDeliveryRequest, stillAllowed: () => void) {
  const details = await taskDelivery(context)
  if (request.targetHead !== details.targetHead || request.targetBranch !== details.targetBranch || request.sourceHead !== details.sourceHead) {
    throw new Error('来源或目标分支已变更，请刷新后重新审阅。')
  }
  if (details.busy || details.dirty.length) throw new Error('目标工作区有未提交改动或正在执行 Git 操作。')
  if (!Array.isArray(request.commits) || !request.commits.length || new Set(request.commits).size !== request.commits.length
    || request.commits.some((id) => typeof id !== 'string' || !details.commits.some((commit) => commit.id === id && !commit.merge))) {
    throw new Error('提交不在此任务的可接收范围内。')
  }
  const selected = details.commits.filter((commit) => request.commits.includes(commit.id) && !commit.received)
  if (!selected.length) return { count: 0, conflicts: [] }
  const staging = await mkdtemp(path.join(tmpdir(), 'astra-task-delivery-'))
  const checkout = path.join(staging, 'checkout')
  let created = false
  try {
    await git(details.targetRoot, 'worktree', 'add', '--detach', '--', checkout, details.targetHead)
    created = true
    for (const commit of selected) {
      try {
        await git(checkout, 'cherry-pick', '-x', commit.id)
      } catch (error) {
        const conflicts = (await git(checkout, 'diff', '--name-only', '--diff-filter=U', '-z')).split('\0').filter(Boolean)
        if (conflicts.length) return { count: 0, conflicts }
        throw new Error('无法应用所选提交。请检查提交依赖、空改动或 Git 提交身份。', { cause: error })
      }
    }
    const prepared = (await git(checkout, 'rev-parse', 'HEAD')).trim()
    const current = await inspect(context)
    if (current.targetRoot !== details.targetRoot || current.targetHead !== details.targetHead || current.sourceHead !== details.sourceHead
      || current.branch !== `refs/heads/${details.targetBranch}` || current.dirty.length || current.busy) {
      throw new Error('来源或目标分支已变更，请刷新后重新审阅。')
    }
    stillAllowed()
    await git(details.targetRoot, 'merge', '--ff-only', '--no-autostash', prepared)
    return { count: selected.length, conflicts: [] }
  } finally {
    if (created) await git(details.targetRoot, 'worktree', 'remove', '--force', '--', checkout).catch(console.error)
    await rmdir(staging).catch(console.error)
  }
}
