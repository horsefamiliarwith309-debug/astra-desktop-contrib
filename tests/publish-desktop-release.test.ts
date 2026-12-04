import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createReleaseManifest } from '../scripts/release-utils.mjs'
import { publishUpdateBundle, releaseIdentity, validateUpdateBundle } from '../scripts/publish-desktop-release.mjs'

const version = '0.1.8'
const commit = 'a'.repeat(40)
const repository = 'matrixorigin/astra-desktop'
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

describe('complete GitHub update releases', () => {
  let root: string
  let directory: string
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'astra-publish-'))
    directory = path.join(root, 'feed')
    const build = path.join(root, 'build')
    const appPath = path.join(root, 'app')
    await mkdir(directory)
    await mkdir(build)
    await mkdir(path.join(appPath, 'Contents/Resources'), { recursive: true })
    await writeFile(path.join(appPath, 'Contents/Resources/app.asar'), 'fixture')
    await writeFile(path.join(root, 'package.json'), JSON.stringify({ version, build: { productName: 'Astra Desktop' } }))
    const names = ['arm64', 'x64'].flatMap((arch) => ['zip', 'dmg'].map((ext) => `astra-desktop-${version}-${arch}.${ext}`))
    await Promise.all(names.map((file) => writeFile(path.join(build, file), `fixture ${file}`)))
    await createReleaseManifest({ repoRoot: root, releaseDir: build, artifactPaths: names.map((file) => path.join(build, file)), appEntries: [{ arch: 'arm64', appPath }], commit, updateFeedUrl: `https://github.com/${repository}/releases/latest/download` })
    for (const file of await readdir(build)) await copyFile(path.join(build, file), path.join(directory, file))
    await indexBundle()
  })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })
  const options = () => ({ directory, version, commit, repository })
  async function indexBundle() {
    const files = (await readdir(directory)).filter((file) => file !== 'update-manifest.json')
    const artifacts = await Promise.all(files.map(async (file) => {
      const bytes = await readFile(path.join(directory, file))
      return { file, bytes: bytes.length, sha256: hash(bytes) }
    }))
    await writeFile(path.join(directory, 'update-manifest.json'), JSON.stringify({ schemaVersion: 1, version, commit: { full: commit }, artifacts }))
  }
  async function uploadedAssets() {
    return Promise.all((await readdir(directory)).map(async (name) => {
      const bytes = await readFile(path.join(directory, name))
      return { name, size: bytes.length, state: 'uploaded', digest: `sha256:${hash(bytes)}` }
    }))
  }
  function ghFixture({ existing = false, incomplete = false, networkError = false, alteredDigest = false, resumeDraft = false } = {}) {
    const calls: string[][] = []
    let created = false
    const release = { databaseId: 42, isDraft: resumeDraft || !existing, targetCommitish: commit }
    const gh = async (args: string[]) => {
      calls.push(args)
      if (args[0] === 'release' && args[1] === 'create') {
        created = true
        return ''
      }
      if (args[0] !== 'release' || args[1] !== 'view') return ''
      if (networkError) throw new Error('HTTP 503')
      if (!existing && !resumeDraft && !created) throw new Error('HTTP 404')
      const assets = await uploadedAssets()
      if (alteredDigest) assets[0].digest = 'sha256:' + '0'.repeat(64)
      return JSON.stringify({ ...release, assets: incomplete ? assets.slice(1) : assets })
    }
    return { gh, calls }
  }
  it('rejects mismatched tags and prerelease versions', () => {
    expect(releaseIdentity(version, `refs/tags/v${version}`)).toEqual({ version, tag: `v${version}` })
    expect(() => releaseIdentity(version, 'refs/tags/v9.0.0')).toThrow('一致')
    expect(() => releaseIdentity('0.1.8-beta', 'refs/heads/main')).toThrow('稳定')
  })
  it('accepts a complete checksummed dual architecture bundle', async () => {
    await expect(validateUpdateBundle(directory, options())).resolves.toHaveLength(7)
  })
  it('rejects missing or altered assets before creating a release', async () => {
    await writeFile(path.join(directory, `astra-desktop-${version}-x64.zip`), 'corrupt')
    const { gh, calls } = ghFixture()
    await expect(publishUpdateBundle(options(), gh)).rejects.toThrow('校验失败')
    expect(calls).toHaveLength(0)
    await rm(path.join(directory, `astra-desktop-${version}-x64.zip`))
    await expect(validateUpdateBundle(directory, options())).rejects.toThrow('不完整')
  })
  it('rejects another repository even when its metadata hashes are valid', async () => {
    const metadata = path.join(directory, 'latest-mac.yml')
    await writeFile(metadata, (await readFile(metadata, 'utf8')).replaceAll(repository, 'other/desktop'))
    const manifestPath = path.join(directory, 'release-manifest.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
    const bytes = await readFile(metadata)
    Object.assign(manifest.artifacts.find((item: { file: string }) => item.file === 'latest-mac.yml'), { bytes: bytes.length, sha256: hash(bytes) })
    await writeFile(manifestPath, JSON.stringify(manifest))
    await indexBundle()
    await expect(validateUpdateBundle(directory, options())).rejects.toThrow('链接或校验')
  })
  it('publishes only after verifying uploaded asset digests', async () => {
    const { gh, calls } = ghFixture()
    await publishUpdateBundle(options(), gh)
    expect(calls.map((args) => args.slice(0, 2).join(' '))).toEqual(['release view', 'release create', 'release view', 'release upload', 'release view', 'release edit'])
    expect(calls[1]).toContain('--draft')
    expect(calls.some((args) => args[0] === 'api')).toBe(false)
    expect(calls.at(-1)).toContain('--latest')
  })
  it('leaves incomplete uploads in draft', async () => {
    const { gh, calls } = ghFixture({ incomplete: true })
    await expect(publishUpdateBundle(options(), gh)).rejects.toThrow('保留草稿')
    expect(calls.some((args) => args[1] === 'edit')).toBe(false)
  })
  it('rejects an uploaded asset with a mismatched digest', async () => {
    const { gh, calls } = ghFixture({ alteredDigest: true })
    await expect(publishUpdateBundle(options(), gh)).rejects.toThrow('远端附件校验失败')
    expect(calls.some((args) => args[1] === 'edit')).toBe(false)
  })
  it('resumes a draft from the same commit without relying on the REST release collection', async () => {
    const { gh, calls } = ghFixture({ resumeDraft: true })
    await publishUpdateBundle(options(), gh)
    expect(calls.some((args) => args[1] === 'create')).toBe(false)
    expect(calls.some((args) => args[0] === 'api')).toBe(false)
    expect(calls.at(-1)).toContain('--latest')
  })
  it('does not overwrite a published version or interpret a network failure as missing release', async () => {
    for (const fixture of [{ existing: true }, { networkError: true }]) {
      const { gh, calls } = ghFixture(fixture)
      await expect(publishUpdateBundle(options(), gh)).rejects.toThrow()
      expect(calls).toHaveLength(1)
    }
  })
})
