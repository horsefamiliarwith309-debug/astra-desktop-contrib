import { constants } from 'node:fs'
import { access, lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { homedir } from 'node:os'
import type { DelegatedTaskWorkspace } from '@shared/types'
import { runCli } from './cli'

export const seatbeltExecutable = '/usr/bin/sandbox-exec'

export async function requireTaskSandbox(): Promise<void> {
  if (process.platform !== 'darwin' || !await access(seatbeltExecutable, constants.X_OK).then(() => true, () => false)) {
    throw new Error('当前平台不支持子任务的本地写入沙箱。')
  }
}

export async function createTaskWorkspace(
  root: string, id: string, source: string, mode: DelegatedTaskWorkspace['mode'],
): Promise<DelegatedTaskWorkspace> {
  await requireTaskSandbox()
  const sourcePath = await realpath(source)
  if (mode === 'read-only') return { mode, path: sourcePath }
  const repositoryRoot = await runCli('git', ['rev-parse', '--show-toplevel'], sourcePath)
    .then(({ stdout }) => realpath(stdout.trim()), () => {
      throw new Error('可写子任务需要 Git 工作区。可以改用只读子任务。')
    })
  const commit = (await runCli('git', ['rev-parse', '--verify', 'HEAD'], repositoryRoot)).stdout.trim()
  const branch = `astra/task-${id}`
  const taskRoot = await prepareRoot(root, id)
  const checkout = path.join(taskRoot, 'checkout')
  await runCli('git', ['-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '-b', branch, '--', checkout, commit], repositoryRoot, 60_000)
  const relative = path.relative(repositoryRoot, sourcePath)
  const workingPath = path.join(checkout, relative)
  const workspace: DelegatedTaskWorkspace = { mode, path: workingPath, checkout, repositoryRoot, branch, baseCommit: commit }
  try {
    let directory = checkout
    for (const part of relative.split(path.sep).filter(Boolean)) {
      directory = path.join(directory, part)
      const entry = await optionalEntry(directory)
      if (!entry) await mkdir(directory)
      else if (!entry.isDirectory()) throw new Error('源目录在基线提交中不是目录，无法创建隔离工作区。')
    }
    return workspace
  } catch (error) {
    await releaseTaskWorktree(root, id, workspace).catch(() => undefined)
    throw error
  }
}

async function optionalEntry(file: string) {
  return lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
}

export async function releaseTaskWorktree(root: string, id: string, workspace: DelegatedTaskWorkspace): Promise<void> {
  if (workspace.mode !== 'worktree' || workspace.branch !== `astra/task-${id}` || !workspace.repositoryRoot || !workspace.baseCommit) {
    throw new Error('此工作区不属于该协作任务。')
  }
  const taskRoot = await prepareRoot(root, id)
  const checkout = path.join(taskRoot, 'checkout')
  const codexRoot = path.resolve(process.env.CODEX_HOME || path.join(homedir(), '.codex'), 'worktrees')
  const canonicalCodexRoot = await realpath(codexRoot).catch(() => codexRoot)
  const isInside = (parent: string, child: string) => child === parent || child.startsWith(parent + path.sep)
  if (workspace.checkout !== checkout || !isInside(checkout, workspace.path) || isInside(canonicalCodexRoot, checkout)) {
    throw new Error('此工作区不属于该协作任务。')
  }
  const repo = await realpath(workspace.repositoryRoot)
  if (repo !== workspace.repositoryRoot || isInside(checkout, repo)) throw new Error('源 Git 仓库已移动。')
  const ownedRef = `refs/heads/${workspace.branch}`
  const registered = (await runCli('git', ['worktree', 'list', '--porcelain', '-z'], repo)).stdout
    .split('\0\0').map((record) => record.split('\0'))
    .find((record) => record[0] === `worktree ${checkout}`)
  const entry = await optionalEntry(checkout)
  if (entry || registered) {
    if (!entry?.isDirectory() || await realpath(checkout) !== checkout || !registered?.includes(`branch ${ownedRef}`)) {
      throw new Error('协作 worktree 已移动、被替换或已切换分支。')
    }
    const { stdout } = await runCli('git', ['-c', 'core.fsmonitor=false', 'status', '--porcelain', '-z',
      '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none'], checkout)
    if (stdout) throw new Error('worktree 含未提交或本地文件，请先保留这些文件。')
    await runCli('git', ['worktree', 'remove', '--', checkout], repo, 60_000)
  }
  // Keep branches with task commits. Git also refuses to delete checked-out or unmerged branches.
  const commit = await runCli('git', ['rev-parse', '--verify', ownedRef], repo).then(({ stdout }) => stdout.trim(), () => undefined)
  if (commit === workspace.baseCommit) await runCli('git', ['branch', '-d', '--', workspace.branch], repo).catch(() => undefined)
}

async function prepareRoot(root: string, id: string): Promise<string> {
  if (!/^[\da-f-]{36}$/i.test(id)) throw new Error('Invalid task directory ID.')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const canonicalRoot = await realpath(root)
  const taskRoot = path.join(canonicalRoot, id)
  await mkdir(taskRoot, { recursive: true, mode: 0o700 })
  if (!(await lstat(taskRoot)).isDirectory() || await realpath(taskRoot) !== taskRoot) {
    throw new Error('The task directory has moved.')
  }
  return taskRoot
}

export async function taskSandbox(
  root: string, id: string, workspace: DelegatedTaskWorkspace, executable?: string, signedInToMoi = false,
): Promise<{ profile: string; environment: Record<string, string>; executable?: string }> {
  if (workspace.releasedAt) throw new Error('此协作 worktree 已释放，历史记录仍可查看。')
  await requireTaskSandbox()
  const taskRoot = await prepareRoot(root, id)
  const scratch = path.join(taskRoot, 'scratch')
  await mkdir(scratch, { recursive: true, mode: 0o700 })
  if (!(await lstat(scratch)).isDirectory() || await realpath(scratch) !== scratch) {
    throw new Error('The task scratch directory has moved.')
  }
  const writable = [scratch]
  if (workspace.mode === 'worktree') {
    const checkout = path.join(taskRoot, 'checkout')
    if (workspace.checkout !== checkout || await realpath(checkout) !== checkout
      || await realpath(workspace.path) !== workspace.path
      || (workspace.path !== checkout && !workspace.path.startsWith(checkout + path.sep))) {
      throw new Error('The task checkout has moved.')
    }
    writable.push(checkout)
  }
  const credentialsRoot = process.env.ASTRA_CLI_CREDENTIALS_DIR?.trim() || path.join(homedir(), '.astra')
  const credentialLock = await advisoryLock(credentialsRoot, 'credentials.json.lock')
  const moiLock = signedInToMoi ? await nativeMoiLock() : undefined
  const launch = executable ? await nativeTaskExecutable(executable) : undefined
  const locks = [credentialLock, moiLock, launch?.lock].filter((entry): entry is string => Boolean(entry))
  const roots = writable.map((dir) => `(subpath ${JSON.stringify(dir)})`).join(' ')
  const profile = [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    `(allow file-write* (literal "/dev/null") ${roots})`,
    ...locks.map((file) => `(allow file-write-data (literal ${JSON.stringify(file)}))`),
    ...(workspace.checkout ? [`(deny file-write* (literal ${JSON.stringify(path.join(workspace.checkout, '.git'))}))`] : []),
  ].join('\n')
  // Keep CLI journals, temporary files and common tool caches inside the task.
  return {
    profile,
    executable: launch?.path ?? executable,
    environment: {
      ASTRA_LOCAL_STATE_ROOT: scratch,
      TMPDIR: scratch,
      XDG_CACHE_HOME: scratch,
      npm_config_cache: path.join(scratch, 'npm-cache'),
    },
  }
}

export async function nativeMoiLock(): Promise<string> {
  const root = process.env.MOI_AUTH_DIR ?? path.join(process.env.HOME || homedir(), '.moi')
  const label = process.env.MOI_AUTH_DIR === undefined ? '~/.moi' : '$MOI_AUTH_DIR'
  if (!path.isAbsolute(root)) throw new Error('MOI_AUTH_DIR 必须是绝对路径。')
  async function privateEntry(file: string, displayPath: string, directory: boolean): Promise<void> {
    const entry = await lstat(file).catch((error: NodeJS.ErrnoException) => {
      const code = error.code || 'UNKNOWN'
      throw new Error(`无法访问 MOI 认证路径 ${displayPath}（${code}）。请检查登录状态与目录权限。`)
    })
    if (entry.isSymbolicLink()) throw new Error(`MOI 认证路径 ${displayPath} 是符号链接（ELOOP）。`)
    if (directory ? !entry.isDirectory() : !entry.isFile() || entry.nlink !== 1) {
      throw new Error(`MOI 认证路径 ${displayPath} 的文件类型或硬链接数量不安全。`)
    }
    if (entry.uid !== process.geteuid?.()) throw new Error(`MOI 认证路径 ${displayPath} 不属于当前用户。`)
    if (entry.mode & 0o077) throw new Error(`MOI 认证路径 ${displayPath} 的权限过宽。`)
  }
  await privateEntry(root, label, true)
  await privateEntry(path.join(root, 'auth.json'), `${label}/auth.json`, false)
  const lock = path.join(root, 'auth.lock')
  await privateEntry(lock, `${label}/auth.lock`, false)
  // CLI auth status has already opened the lock. Allow its data access only.
  const canonicalRoot = await realpath(root).catch((error: NodeJS.ErrnoException) => {
    throw new Error(`无法解析 MOI 认证路径 ${label}（${error.code || 'UNKNOWN'}）。`)
  })
  return path.join(canonicalRoot, 'auth.lock')
}

async function advisoryLock(root: string, name: string): Promise<string | undefined> {
  try {
    const file = path.join(await realpath(root), name)
    return (await lstat(file)).isFile() ? file : undefined
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function nativeTaskExecutable(executable: string): Promise<{ path: string; lock: string } | undefined> {
  // The MOI wrapper sets its global state directory unconditionally. Use the
  // managed binary directly inside a task while preserving the install lease.
  const resolved = await realpath(executable)
  const directory = path.dirname(resolved)
  const root = path.basename(directory) === 'bin' ? path.dirname(directory)
    : path.basename(path.dirname(directory)) === 'releases' ? path.dirname(path.dirname(directory)) : undefined
  if (!root || path.basename(resolved) !== 'astra') return undefined
  const manifest = path.join(root, 'installation.json')
  const text = await readFile(manifest, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  if (!text || JSON.parse(text).schema !== 'moi-client-update-v1') return undefined
  const current = path.join(root, 'current', 'astra')
  const binary = await realpath(current)
  const releases = path.join(root, 'releases')
  const release = path.relative(releases, path.dirname(binary))
  if (!/^[a-f0-9]{64}$/.test(release) || path.basename(binary) !== 'astra') throw new Error('The managed Astra release could not be verified.')
  const lock = await advisoryLock(root, 'runtime.lock')
  if (!lock) throw new Error('The managed Astra runtime lock is missing.')
  return { path: current, lock }
}
