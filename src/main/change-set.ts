import { execFile } from 'node:child_process'
import { constants, createReadStream } from 'node:fs'
import { mkdir, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import type { WorkspaceChangeSet, WorkspaceFileChange, WorkspaceReviewFile, WorkspaceReviewPage } from '@shared/types'

const execute = promisify(execFile)
const MAX_PATCH_BYTES = 10 * 1024 * 1024
const MAX_LISTED_FILES = 200
const MAX_FILE_PATCH_BYTES = 16 * 1024 * 1024
const MAX_REVIEW_BYTES = 128 * 1024 * 1024
const REVIEW_PAGE_SIZE = 15
const REVIEW_CHUNK_BYTES = 32 * 1024
const REVIEW_CHUNK_LINES = 400
const patchLimitHint = '改动超过 10 MB，无法在应用内审阅。请在工作区查看文件改动。'
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

type FileStat = { additions: number; deletions: number; binary: boolean }
type ReviewIndexFile = Omit<WorkspaceReviewFile, 'index' | 'chunks'> & { offsets?: number[] }

export type WorkspaceTreeSnapshot = {
  repoRoot: string
  workspaceRelative: string
  worktreeTree: string
  objectRoot: string
  objectEnvironment: NodeJS.ProcessEnv
}

type GitOptions = { env?: NodeJS.ProcessEnv }

async function git(cwd: string, args: string[], options: GitOptions = {}): Promise<{ stdout: string; stderr: string }> {
  return execute('git', ['-C', cwd, ...args], {
    timeout: 15_000,
    maxBuffer: 10 * 1024 * 1024,
    ...options,
  })
}

function changeSetRoot(): string {
  return path.join(app.getPath('userData'), 'change-sets')
}

function isPathInside(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate)
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
}

export async function captureWorkspaceTree(workspacePath: string, baseline?: WorkspaceTreeSnapshot): Promise<WorkspaceTreeSnapshot | null> {
  const resolvedWorkspace = await realpath(workspacePath).catch(() => null)
  if (!resolvedWorkspace) return null
  const repoRoot = (await git(resolvedWorkspace, ['rev-parse', '--show-toplevel']).catch(() => null))?.stdout.trim()
  if (!repoRoot) return null
  const resolvedRepoRoot = await realpath(repoRoot)
  const workspaceRelative = path.relative(resolvedRepoRoot, resolvedWorkspace) || '.'
  if (baseline && (baseline.repoRoot !== resolvedRepoRoot || baseline.workspaceRelative !== workspaceRelative)) return null
  const objectRoot = baseline?.objectRoot || await mkdtemp(path.join(os.tmpdir(), 'astra-change-objects-'))
  try {
    let objectEnvironment = baseline?.objectEnvironment
    if (!objectEnvironment) {
      const originalObjects = (await git(resolvedRepoRoot, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'])).stdout.trim()
      const objectDirectory = path.join(objectRoot, 'objects')
      await mkdir(objectDirectory, { mode: 0o700 })
      objectEnvironment = {
        ...process.env,
        GIT_OBJECT_DIRECTORY: objectDirectory,
        GIT_ALTERNATE_OBJECT_DIRECTORIES: [JSON.stringify(originalObjects), process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES]
          .filter(Boolean).join(path.delimiter),
      }
    }
    const indexRoot = await mkdtemp(path.join(objectRoot, 'index-'))
    try {
      const env = { ...objectEnvironment, GIT_INDEX_FILE: path.join(indexRoot, 'index') }
      const hasHead = await git(resolvedRepoRoot, ['rev-parse', '--verify', 'HEAD'], { env }).then(() => true).catch(() => false)
      await git(resolvedRepoRoot, ['read-tree', hasHead ? 'HEAD' : '--empty'], { env })
      await git(resolvedWorkspace, ['add', '-A', '--', '.'], { env })
      const worktreeTree = (await git(resolvedRepoRoot, ['write-tree'], { env })).stdout.trim()
      return { repoRoot: resolvedRepoRoot, workspaceRelative, worktreeTree, objectRoot, objectEnvironment }
    } finally {
      await rm(indexRoot, { recursive: true, force: true })
    }
  } catch (error) {
    if (!baseline) await rm(objectRoot, { recursive: true, force: true })
    throw error
  }
}

export async function disposeWorkspaceTree(snapshot: WorkspaceTreeSnapshot | null | undefined): Promise<void> {
  if (snapshot) await rm(snapshot.objectRoot, { recursive: true, force: true })
}

function parseNumstat(value: string): FileStat[] {
  const records = value.split('\0').slice(0, -1)
  const result: FileStat[] = []
  for (let i = 0; i < records.length; i += 1) {
    const [additions, deletions, ...file] = records[i].split('\t')
    result.push({
      additions: additions === '-' ? 0 : Number(additions) || 0,
      deletions: deletions === '-' ? 0 : Number(deletions) || 0,
      binary: additions === '-' || deletions === '-',
    })
    if (file.length === 1 && file[0] === '') i += 2
  }
  return result
}

function parseNameStatus(value: string): Array<Omit<WorkspaceFileChange, 'additions' | 'deletions'>> {
  const records = value.split('\0').slice(0, -1)
  const result: Array<Omit<WorkspaceFileChange, 'additions' | 'deletions'>> = []
  for (let i = 0; i < records.length;) {
    const status = records[i++]
    const first = records[i++]
    if (status.startsWith('R') || status.startsWith('C')) {
      result.push({ status: status.startsWith('R') ? 'renamed' : 'added', path: records[i++], previousPath: first })
    } else {
      result.push({
        status: status.startsWith('A') ? 'added' : status.startsWith('D') ? 'deleted' : 'modified',
        path: first,
      })
    }
  }
  return result
}

async function gitPatch(
  cwd: string, trees: string[], paths: string[], env: NodeJS.ProcessEnv, maxBuffer: number,
): Promise<Buffer | null> {
  try {
    const { stdout } = await execute('git', [
      '-C', cwd, '--literal-pathspecs', 'diff', '-M', '--full-index', '--no-ext-diff', '--no-textconv',
      '--no-color', '--unified=3', ...trees, '--', ...paths,
    ], { encoding: 'buffer', timeout: 15_000, maxBuffer, env })
    return stdout
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return null
    throw error
  }
}

function isUtf8(patch: Buffer): boolean {
  try {
    decoder.decode(patch)
    return true
  } catch {
    return false
  }
}

function patchChunks(patch: Buffer): number[] {
  const offsets = [0]
  let start = 0
  while (start < patch.length) {
    const limit = Math.min(start + REVIEW_CHUNK_BYTES, patch.length)
    const bounded = patch.subarray(0, limit)
    let end = limit
    let lastLine = start
    let lines = 0
    // Keep whole lines together when they fit and bound the number of rendered spans.
    for (; lines < REVIEW_CHUNK_LINES; lines += 1) {
      const newline = bounded.indexOf(10, lastLine)
      if (newline < 0) break
      lastLine = newline + 1
    }
    if (lastLine > start && (limit < patch.length || lines === REVIEW_CHUNK_LINES)) end = lastLine
    while (end < patch.length && (patch[end] & 0xc0) === 0x80) end -= 1
    offsets.push(end)
    start = end
  }
  return offsets
}

async function saveFileReview(
  snapshot: WorkspaceTreeSnapshot, trees: string[], files: WorkspaceFileChange[], stats: FileStat[],
): Promise<NonNullable<WorkspaceChangeSet['fileReview']>> {
  const root = changeSetRoot()
  await mkdir(root, { recursive: true, mode: 0o700 })
  const dir = await mkdtemp(path.join(root, 'review-'))
  const manifest: ReviewIndexFile[] = []
  let savedBytes = 0
  try {
    for (const [index, file] of files.entries()) {
      if (stats[index]?.binary) {
        manifest.push({ ...file, unavailable: 'binary' })
        continue
      }
      if (savedBytes >= MAX_REVIEW_BYTES) {
        manifest.push({ ...file, unavailable: 'snapshot-limit' })
        continue
      }
      const paths = file.previousPath ? [file.previousPath, file.path] : [file.path]
      const patch = await gitPatch(snapshot.repoRoot, trees, paths, snapshot.objectEnvironment, MAX_FILE_PATCH_BYTES)
        .catch(() => undefined)
      if (patch === null) manifest.push({ ...file, unavailable: 'file-limit' })
      else if (!patch?.length) manifest.push({ ...file, unavailable: 'unreadable' })
      else if (!isUtf8(patch)) manifest.push({ ...file, unavailable: 'encoding' })
      else if (savedBytes + patch.length > MAX_REVIEW_BYTES) manifest.push({ ...file, unavailable: 'snapshot-limit' })
      else {
        try {
          await writeFile(path.join(dir, `${index}.patch`), patch, { mode: 0o600 })
          manifest.push({ ...file, offsets: patchChunks(patch) })
          savedBytes += patch.length
        } catch {
          manifest.push({ ...file, unavailable: 'unreadable' })
        }
      }
    }
    await writeFile(path.join(dir, 'files.json'), JSON.stringify(manifest), { mode: 0o600 })
    return { id: path.basename(dir), unavailable: manifest.filter((file) => file.unavailable).length }
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}

export async function createWorkspaceChangeSet(
  workspaceId: string,
  messageId: string,
  workspacePath: string,
  baseline: WorkspaceTreeSnapshot,
): Promise<WorkspaceChangeSet | null> {
  const after = await captureWorkspaceTree(workspacePath, baseline)
  if (!after || after.worktreeTree === baseline.worktreeTree) return null
  const trees = [baseline.worktreeTree, after.worktreeTree]
  const pathArgs = ['--', baseline.workspaceRelative]
  const gitObjects = { env: baseline.objectEnvironment }
  const [numstat, nameStatus] = await Promise.all([
    git(after.repoRoot, ['--literal-pathspecs', 'diff', '--numstat', '-z', '-M', ...trees, ...pathArgs], gitObjects),
    git(after.repoRoot, ['--literal-pathspecs', 'diff', '--name-status', '-z', '-M', ...trees, ...pathArgs], gitObjects),
  ])
  const stats = parseNumstat(numstat.stdout)
  const changes = parseNameStatus(nameStatus.stdout)
  const files: WorkspaceFileChange[] = changes.map((change, index) => ({
    ...change,
    additions: stats[index]?.additions || 0,
    deletions: stats[index]?.deletions || 0,
  }))
  if (!files.length) return null
  const patch = files.length <= MAX_LISTED_FILES && !stats.some((file) => file.binary)
    ? await gitPatch(after.repoRoot, trees, [baseline.workspaceRelative], baseline.objectEnvironment, MAX_PATCH_BYTES).catch(() => null)
    : null
  let patchPath = ''
  let fileReview: WorkspaceChangeSet['fileReview']
  if (patch && isUtf8(patch)) {
    const root = changeSetRoot()
    await mkdir(root, { recursive: true, mode: 0o700 })
    const safeId = path.basename(messageId).replace(/[^A-Za-z0-9._-]/g, '_')
    patchPath = path.join(root, `${safeId}.patch`)
    await writeFile(patchPath, patch, { mode: 0o600 })
  } else {
    fileReview = await saveFileReview(after, trees, files, stats)
  }
  return {
    id: messageId,
    messageId,
    workspaceId,
    createdAt: new Date().toISOString(),
    files: files.slice(0, MAX_LISTED_FILES),
    fileCount: files.length,
    additions: stats.reduce((total, item) => total + item.additions, 0),
    deletions: stats.reduce((total, item) => total + item.deletions, 0),
    patchPath,
    ...(fileReview ? { fileReview } : {}),
  }
}

export async function readWorkspaceChangeSetPatch(changeSet: WorkspaceChangeSet): Promise<string> {
  if (!changeSet.patchPath) throw new Error(changeSet.unavailableReason || '这次任务没有可审阅的 Diff。')
  if (!isPathInside(changeSetRoot(), changeSet.patchPath)) throw new Error('改动记录路径无效。')
  // The inclusive end offset reads at most one byte beyond the limit.
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of createReadStream(changeSet.patchPath, { start: 0, end: MAX_PATCH_BYTES })) {
    size += chunk.length
    if (size > MAX_PATCH_BYTES) throw new Error(patchLimitHint)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

async function loadFileReview(changeSet: WorkspaceChangeSet): Promise<{ dir: string; files: ReviewIndexFile[] }> {
  const id = changeSet.fileReview?.id
  if (!id || !/^review-[a-zA-Z0-9]{6}$/.test(id)) throw new Error('找不到分文件审阅记录。')
  const root = await realpath(changeSetRoot()).catch(() => undefined)
  const dir = root && await realpath(path.join(root, id)).catch(() => undefined)
  if (!root || !dir) throw new Error('找不到分文件审阅记录。')
  if (path.dirname(dir) !== root || path.basename(dir) !== id) throw new Error('改动记录路径无效。')
  try {
    const handle = await open(path.join(dir, 'files.json'), constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const files: unknown = JSON.parse(await handle.readFile('utf8'))
      if (!Array.isArray(files) || files.length !== changeSet.fileCount) throw new Error('Invalid Diff index')
      return { dir, files: files as ReviewIndexFile[] }
    } finally {
      await handle.close()
    }
  } catch (error) {
    throw new Error('无法读取分文件审阅记录。', { cause: error })
  }
}

export async function listWorkspaceReviewFiles(changeSet: WorkspaceChangeSet, page: number): Promise<WorkspaceReviewPage> {
  const { files } = await loadFileReview(changeSet)
  const start = (page - 1) * REVIEW_PAGE_SIZE
  if (!Number.isSafeInteger(page) || start < 0 || start >= files.length) throw new Error('文件页码超出范围。')
  return {
    files: files.slice(start, start + REVIEW_PAGE_SIZE).map(({ offsets, ...file }, index) => ({
      ...file, index: start + index, chunks: offsets ? offsets.length - 1 : 0,
    })),
    total: files.length,
    pageSize: REVIEW_PAGE_SIZE,
  }
}

export async function readWorkspaceReviewChunk(changeSet: WorkspaceChangeSet, fileIndex: number, chunk: number): Promise<string> {
  const { dir, files } = await loadFileReview(changeSet)
  const offsets = files[fileIndex]?.offsets
  const start = offsets?.[chunk - 1]
  const end = offsets?.[chunk]
  if (!Number.isSafeInteger(fileIndex) || !Number.isSafeInteger(chunk) || start === undefined || end === undefined
    || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end - start > REVIEW_CHUNK_BYTES) {
    throw new Error('Diff 分段超出范围。')
  }
  try {
    const handle = await open(path.join(dir, `${fileIndex}.patch`), constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const buffer = Buffer.alloc(end - start)
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
      if (bytesRead !== buffer.length) throw new Error('Incomplete Diff chunk')
      return decoder.decode(buffer)
    } finally {
      await handle.close()
    }
  } catch (error) {
    throw new Error('无法读取保存的 Diff 分段。', { cause: error })
  }
}
