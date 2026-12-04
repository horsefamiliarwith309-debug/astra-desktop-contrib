import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { describe, expect, it } from 'vitest'
import { nextDesktopVersion, prepareDesktopRelease } from '../scripts/prepare-desktop-release.mjs'

describe('automatic Desktop release version preparation', () => {
  it('compares numeric stable versions and advances beyond releases, drafts and tags', () => {
    expect(nextDesktopVersion('0.1.9', ['v0.1.9', 'v0.1.7'])).toBe('0.1.10')
    expect(nextDesktopVersion('0.1.2', ['v0.1.9', 'v0.1.10'])).toBe('0.1.11')
    expect(nextDesktopVersion('0.1.9', ['v0.2.0', 'nightly', 'v2.0.0-beta'])).toBe('0.2.1')
    expect(nextDesktopVersion('0.3.0', ['v0.1.10'])).toBe('0.3.0')
    expect(() => nextDesktopVersion('0.1.9-beta', [])).toThrow('稳定版本')
  })
  it('keeps a not-yet-published prepared version on repeated runs and preserves other package fields', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'astra-release-version-'))
    const file = path.join(root, 'package.json')
    try {
      await writeFile(file, JSON.stringify({ version: '0.1.9', name: 'fixture', scripts: { test: 'unchanged' } }))
      const run = async (command: string) => command === 'gh' ? 'v0.1.9\n' : 'abc\trefs/tags/v0.1.9\n'
      const dry = await prepareDesktopRelease({ directory: root, run, dryRun: true })
      expect(dry.version).toBe('0.1.10')
      expect(JSON.parse(await readFile(file, 'utf8')).version).toBe('0.1.9')
      expect((await prepareDesktopRelease({ directory: root, run })).written).toBe(true)
      expect((await prepareDesktopRelease({ directory: root, run })).changed).toBe(false)
      expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ version: '0.1.10', name: 'fixture', scripts: { test: 'unchanged' } })
    } finally { await rm(root, { recursive: true, force: true }) }
  })
  it('does not edit package.json on remote failure or concurrent edits', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'astra-release-version-'))
    const file = path.join(root, 'package.json'), original = '{"version":"0.1.9"}\n'
    try {
      await writeFile(file, original)
      await expect(prepareDesktopRelease({ directory: root, run: async () => { throw new Error('remote offline') } })).rejects.toThrow('remote offline')
      expect(await readFile(file, 'utf8')).toBe(original)
      const edited = '{"version":"0.1.9","name":"concurrent"}\n'
      await expect(prepareDesktopRelease({ directory: root, run: async () => { await writeFile(file, edited); return 'v0.1.9' } })).rejects.toThrow('已改变')
      expect(await readFile(file, 'utf8')).toBe(edited)
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})
