import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const state = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({
  app: { getPath: (name: string) => name === 'userData' ? state.userData : '/tmp' },
}))

import { captureWorkspaceTree, createWorkspaceChangeSet, disposeWorkspaceTree, listWorkspaceReviewFiles, readWorkspaceChangeSetPatch, readWorkspaceReviewChunk, type WorkspaceTreeSnapshot } from '../src/main/change-set'

const execute = promisify(execFile)
const git = (cwd: string, args: string[]) => execute('git', ['-C', cwd, ...args])

describe('workspace change sets', () => {
  let root = ''
  let repo = ''
  const captured: WorkspaceTreeSnapshot[] = []

  async function capture(workspace: string) {
    const snapshot = await captureWorkspaceTree(workspace)
    if (snapshot) captured.push(snapshot)
    return snapshot
  }

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'astra-change-set-'))
    state.userData = path.join(root, 'app')
    repo = path.join(root, 'repo')
    await mkdir(state.userData, { recursive: true })
    await mkdir(repo, { recursive: true })
    await execute('git', ['init', '--quiet', repo])
    await git(repo, ['config', 'user.name', 'Test'])
    await git(repo, ['config', 'user.email', 'test@example.invalid'])
    await writeFile(path.join(repo, 'tracked.txt'), 'base\n')
    await writeFile(path.join(repo, 'delete.txt'), 'delete me\n')
    await git(repo, ['add', '.'])
    await git(repo, ['commit', '--quiet', '-m', 'Initial'])
  })

  afterEach(async () => {
    await Promise.all(captured.splice(0).map(disposeWorkspaceTree))
    await rm(root, { recursive: true, force: true })
  })

  it('describes all changes in the interval without changing task or independent user files', async () => {
    await writeFile(path.join(repo, 'preexisting.txt'), 'user before task\n')
    const baseline = await capture(repo)
    expect(baseline).not.toBeNull()

    await writeFile(path.join(repo, 'tracked.txt'), 'base\nmodel change\n')
    await writeFile(path.join(repo, 'new.txt'), 'new file\n')
    await rm(path.join(repo, 'delete.txt'))
    await git(repo, ['add', '-A'])
    await writeFile(path.join(repo, 'user-note.txt'), 'independent edit during the task\n')
    const changeSet = await createWorkspaceChangeSet('workspace', 'message', repo, baseline!)

    expect(changeSet).not.toBeNull()
    expect(changeSet!.fileCount).toBe(4)
    expect(changeSet!.additions).toBeGreaterThan(0)
    expect(changeSet!.deletions).toBeGreaterThan(0)
    expect(changeSet!.files.find((file) => file.path === 'tracked.txt')?.status).toBe('modified')
    expect(changeSet!.files.find((file) => file.path === 'new.txt')?.status).toBe('added')
    expect(changeSet!.files.find((file) => file.path === 'delete.txt')?.status).toBe('deleted')
    expect(await readWorkspaceChangeSetPatch(changeSet!)).toContain('model change')

    expect(changeSet!.files.map((file) => file.path)).toContain('user-note.txt')
    expect(await readFile(path.join(repo, 'user-note.txt'), 'utf8')).toBe('independent edit during the task\n')
    expect(await readFile(path.join(repo, 'preexisting.txt'), 'utf8')).toBe('user before task\n')
    expect(await readFile(path.join(repo, 'tracked.txt'), 'utf8')).toBe('base\nmodel change\n')
  })

  it('supports workspaces that are repository subdirectories', async () => {
    const workspace = path.join(repo, 'packages', 'app')
    await mkdir(workspace, { recursive: true })
    await writeFile(path.join(workspace, 'file.txt'), 'before\n')
    await git(repo, ['add', '.'])
    await git(repo, ['commit', '--quiet', '-m', 'Add app'])
    const baseline = await capture(workspace)
    await writeFile(path.join(workspace, 'file.txt'), 'after\n')
    const changeSet = await createWorkspaceChangeSet('workspace', 'message', workspace, baseline!)

    expect(changeSet?.files.map((file) => file.path)).toEqual(['packages/app/file.txt'])
    expect(await readFile(path.join(workspace, 'file.txt'), 'utf8')).toBe('after\n')
  })

  it('reviews a multi-file Diff over 10 MiB in bounded chunks from the saved snapshot', async () => {
    const baseline = (await capture(repo))!
    const largeText = `${'文'.repeat(171)}\n`.repeat(11_000)
    for (const name of ['one.txt', 'two.txt']) await writeFile(path.join(repo, name), largeText)
    const changes = (await createWorkspaceChangeSet('workspace', 'large-patch', repo, baseline))!
    expect(changes).toMatchObject({
      fileCount: 2, additions: 22_000, deletions: 0, patchPath: '', fileReview: { unavailable: 0 },
    })
    await writeFile(path.join(repo, 'one.txt'), 'live change after the checkpoint\n')
    await disposeWorkspaceTree(baseline)
    const files = (await listWorkspaceReviewFiles(changes, 1)).files
    expect(files.map((file) => file.path)).toEqual(['one.txt', 'two.txt'])
    for (const file of files) {
      const chunks: string[] = []
      for (let i = 1; i <= file.chunks; i += 1) {
        const chunk = await readWorkspaceReviewChunk(changes, file.index, i)
        expect(Buffer.byteLength(chunk)).toBeLessThanOrEqual(32 * 1024)
        chunks.push(chunk)
      }
      expect(chunks.join('').split('\n').filter((line) => line.startsWith('+文')).join('\n') + '\n')
        .toBe(largeText.split('\n').filter(Boolean).map((line) => `+${line}`).join('\n') + '\n')
    }
    await expect(readWorkspaceReviewChunk(changes, 0, files[0].chunks + 1)).rejects.toThrow('分段超出范围')
    await expect(listWorkspaceReviewFiles(changes, 2)).rejects.toThrow('文件页码超出范围')
    await rm(path.join(state.userData, 'change-sets', changes.fileReview!.id, '0.patch'))
    await expect(readWorkspaceReviewChunk(changes, 0, 1)).rejects.toThrow('无法读取保存的 Diff 分段')
    expect(await readWorkspaceReviewChunk(changes, files[1].index, 1)).toContain('diff --git a/two.txt')
  }, 15_000)

  it('paginates beyond 200 files and explains binary, encoding and file-size limits', async () => {
    const baseline = (await capture(repo))!
    await Promise.all(Array.from({ length: 205 }, (_, i) =>
      writeFile(path.join(repo, `file-${String(i).padStart(3, '0')}.txt`), `line ${i}\n`)))
    await writeFile(path.join(repo, 'binary.dat'), Buffer.from([0, 128, 255]))
    await writeFile(path.join(repo, 'encoding.txt'), Buffer.from([65, 255, 10]))
    await writeFile(path.join(repo, 'oversized.txt'), `${'x'.repeat(1024)}\n`.repeat(17_000))
    await writeFile(path.join(repo, 'special\tline\n[name].txt'), 'valid literal path\n')
    const changes = (await createWorkspaceChangeSet('workspace', 'many-files', repo, baseline))!
    expect(changes.fileCount).toBe(209)
    expect(changes.files).toHaveLength(200)
    expect(changes.fileReview?.unavailable).toBe(3)
    const first = await listWorkspaceReviewFiles(changes, 1)
    const last = await listWorkspaceReviewFiles(changes, Math.ceil(first.total / first.pageSize))
    expect(first.files[0]).toMatchObject({ path: 'binary.dat', unavailable: 'binary', chunks: 0 })
    expect(first.files[1]).toMatchObject({ path: 'encoding.txt', unavailable: 'encoding', chunks: 0 })
    expect(last.files.find((file) => file.path === 'oversized.txt')?.unavailable).toBe('file-limit')
    const literal = last.files.at(-1)!
    expect(literal.path).toBe('special\tline\n[name].txt')
    expect(await readWorkspaceReviewChunk(changes, literal.index, 1)).toContain('+valid literal path')
    await expect(readWorkspaceReviewChunk(changes, first.files[0].index, 1)).rejects.toThrow('分段超出范围')
  }, 15_000)

  it('keeps UTF-8 code points whole when a single line spans several chunks', async () => {
    const baseline = (await capture(repo))!
    const longLine = '😀'.repeat(9_000)
    await writeFile(path.join(repo, 'unbroken.txt'), longLine)
    await writeFile(path.join(repo, 'binary.dat'), Buffer.from([0, 1, 255]))
    const changes = (await createWorkspaceChangeSet('workspace', 'long-line', repo, baseline))!
    const file = (await listWorkspaceReviewFiles(changes, 1)).files.at(-1)!
    const pieces = await Promise.all(Array.from({ length: file.chunks }, (_, i) => readWorkspaceReviewChunk(changes, file.index, i + 1)))
    expect(pieces.length).toBeGreaterThan(1)
    expect(pieces.join('')).toContain(`+${longLine}`)
  })

  it('allows patches at the read limit and rejects one byte above it', async () => {
    const baseline = (await capture(repo))!
    await writeFile(path.join(repo, 'small.txt'), 'change\n')
    const changes = (await createWorkspaceChangeSet('workspace', 'boundary-patch', repo, baseline))!
    const limit = 10 * 1024 * 1024
    await writeFile(changes.patchPath, 'x'.repeat(limit))
    expect((await readWorkspaceChangeSetPatch(changes)).length).toBe(limit)
    await writeFile(changes.patchPath, 'x'.repeat(limit + 1))
    await expect(readWorkspaceChangeSetPatch(changes)).rejects.toThrow('超过 10 MB')
  })

  it.each([false, true])('keeps new blobs out of the real object database (linked worktree: %s)', async (linked) => {
    const workspace = linked ? path.join(root, 'linked') : repo
    if (linked) await git(repo, ['worktree', 'add', '--detach', workspace])
    const beforePath = path.join(workspace, 'before-untracked.txt')
    const afterPath = path.join(workspace, 'after-untracked.txt')
    await writeFile(beforePath, 'isolated baseline blob\n')
    const beforeOid = (await git(workspace, ['hash-object', beforePath])).stdout.trim()
    const baseline = (await capture(workspace))!
    await writeFile(afterPath, 'isolated end blob\n')
    const afterOid = (await git(workspace, ['hash-object', afterPath])).stdout.trim()
    const summary = await createWorkspaceChangeSet('workspace', 'isolated', workspace, baseline)
    expect(summary?.files.map((file) => file.path)).toEqual(['after-untracked.txt'])
    expect(await readWorkspaceChangeSetPatch(summary!)).toContain('isolated end blob')
    for (const oid of [beforeOid, afterOid, baseline.worktreeTree]) {
      await expect(git(workspace, ['cat-file', '-e', oid])).rejects.toThrow()
    }
    expect((await git(workspace, ['diff', '--cached', '--name-only'])).stdout).toBe('')
  })

  it('returns no change set for non-Git directories', async () => {
    const plain = path.join(root, 'plain')
    await mkdir(plain)
    expect(await capture(plain)).toBeNull()
  })
})
