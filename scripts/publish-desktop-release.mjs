import { execFile as execFileCallback } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFile, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import yaml from 'js-yaml'
import { verifyReleaseManifest } from './release-utils.mjs'

const execFile = promisify(execFileCallback)
const run = async (command, args) => (await execFile(command, args, { maxBuffer: 8 * 1024 * 1024 })).stdout.trim()

export function releaseIdentity(version, ref) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw new Error('仅支持稳定的 X.Y.Z 版本。')
  const tag = `v${version}`
  if (ref.startsWith('refs/tags/') && ref !== `refs/tags/${tag}`) throw new Error('Tag 版本必须与 package.json 一致。')
  return { version, tag }
}

export async function validateUpdateBundle(directory, { version, commit, repository }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^[a-f0-9]{40}$/.test(commit)) throw new Error('发布仓库或提交无效。')
  const required = ['latest-mac.yml', 'release-manifest.json', 'update-manifest.json',
    ...['arm64', 'x64'].flatMap((arch) => ['dmg', 'zip'].map((ext) => `astra-desktop-${version}-${arch}.${ext}`))].sort()
  const actual = (await readdir(directory)).sort()
  if (JSON.stringify(actual) !== JSON.stringify(required)) throw new Error('发布附件不完整或包含额外文件。')
  const manifest = await verifyReleaseManifest(path.join(directory, 'release-manifest.json'))
  const index = JSON.parse(await readFile(path.join(directory, 'update-manifest.json'), 'utf8'))
  if (index.schemaVersion !== 1 || manifest.version !== version || index.version !== version || manifest.commit?.full !== commit || index.commit?.full !== commit) {
    throw new Error('发布版本或提交与构建清单不一致。')
  }
  const indexed = required.filter((file) => file !== 'update-manifest.json')
  if (JSON.stringify(index.artifacts.map((item) => item.file).sort()) !== JSON.stringify(indexed)) throw new Error('更新索引不完整。')
  for (const item of index.artifacts) {
    const bytes = await readFile(path.join(directory, item.file))
    if (bytes.length !== item.bytes || createHash('sha256').update(bytes).digest('hex') !== item.sha256) throw new Error(`更新附件校验失败：${item.file}`)
  }
  const metadata = yaml.load(await readFile(path.join(directory, 'latest-mac.yml'), 'utf8'))
  if (metadata.version !== version || metadata.files?.length !== 2) throw new Error('更新源版本或架构不完整。')
  for (const arch of ['arm64', 'x64']) {
    const file = `astra-desktop-${version}-${arch}.zip`
    const url = `https://github.com/${repository}/releases/download/v${version}/${file}`
    const entry = metadata.files.find((item) => item.url === url)
    const bytes = await readFile(path.join(directory, file))
    if (!entry || entry.size !== bytes.length || entry.sha512 !== createHash('sha512').update(bytes).digest('base64')) {
      throw new Error(`更新 ZIP 链接或校验不匹配：${arch}`)
    }
  }
  return required
}

export async function publishUpdateBundle({ directory, version, commit, repository }, gh = (args) => run('gh', args)) {
  const { tag } = releaseIdentity(version, `refs/tags/v${version}`)
  const files = await validateUpdateBundle(directory, { version, commit, repository })
  // A draft may have no Git tag yet, so /releases/tags/:tag returns 404.
  // GitHub Actions' GITHUB_TOKEN may also omit drafts from the REST collection.
  // gh release view resolves the version directly, including its draft fallback.
  const findRelease = async () => JSON.parse(await gh([
    'release', 'view', tag, '--repo', repository,
    '--json', 'databaseId,isDraft,targetCommitish,assets',
  ]))
  const isNotFound = (error) => /HTTP 404|not found|no release found/i.test(`${error?.message || ''}\n${error?.stderr || ''}`)
  let release
  try {
    release = await findRelease()
  } catch (error) {
    if (!isNotFound(error)) throw error
  }
  if (release && (!release.isDraft || release.targetCommitish !== commit)) throw new Error('只允许续传同一提交的草稿 Release；已发布版本不可覆盖。')
  if (!release) {
    await gh(['release', 'create', tag, '--repo', repository, '--target', commit, '--draft', '--title', `Astra Desktop ${version}`, '--generate-notes'])
    release = await findRelease()
  }
  if (!release?.databaseId || !release.isDraft || release.targetCommitish !== commit) throw new Error('无法定位同一提交的草稿 Release，停止上传。')
  await gh(['release', 'upload', tag, '--repo', repository, '--clobber', ...files.map((file) => path.join(directory, file))])
  const uploaded = await findRelease()
  if (!uploaded.isDraft || uploaded.targetCommitish !== commit) throw new Error('上传期间 Release 状态或提交发生变化，停止发布。')
  if (uploaded.assets.length !== files.length) throw new Error('远端 Release 附件数量不匹配，保留草稿。')
  for (const file of files) {
    const asset = uploaded.assets.find((item) => item.name === file)
    const bytes = await readFile(path.join(directory, file))
    const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
    if (!asset || asset.state !== 'uploaded' || asset.size !== bytes.length || asset.digest !== digest) throw new Error(`远端附件校验失败，保留草稿：${file}`)
  }
  await gh(['release', 'edit', tag, '--repo', repository, '--draft=false', '--prerelease=false', '--latest'])
}

async function main() {
  const pkg = JSON.parse(await readFile('package.json', 'utf8'))
  const { version, tag } = releaseIdentity(pkg.version, process.env.GITHUB_REF || '')
  const commit = await run('git', ['rev-parse', 'HEAD'])
  if (process.argv[2] === 'plan') {
    const publish = process.env.GITHUB_EVENT_NAME === 'push' || process.env.PUBLISH_RELEASE === 'true'
    if (publish) await run('git', ['merge-base', '--is-ancestor', commit, `origin/${process.env.DEFAULT_BRANCH || 'main'}`])
    await appendFile(process.env.GITHUB_OUTPUT, `version=${version}\ntag=${tag}\ncommit=${commit}\npublish=${Boolean(publish)}\n`)
  } else if (process.argv[2] === 'publish') {
    await publishUpdateBundle({ directory: path.resolve(process.argv[3] || 'release/update-feed'), version, commit, repository: process.env.GITHUB_REPOSITORY })
  } else {
    throw new Error('使用 plan 或 publish。')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
