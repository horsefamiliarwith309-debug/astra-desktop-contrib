import { execFile as execFileCallback } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'

const execute = promisify(execFileCallback)
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
function parts(version) {
  if (!stable.test(version)) throw new Error(`不是稳定版本：${version}`)
  const value = version.split('.').map(Number)
  if (!value.every(Number.isSafeInteger)) throw new Error('版本号超出支持范围。')
  return value
}
function compare(a, b) {
  const left = parts(a), right = parts(b)
  for (let index = 0; index < 3; index++) if (left[index] !== right[index]) return left[index] - right[index]
  return 0
}

export function nextDesktopVersion(current, occupied) {
  parts(current)
  const versions = occupied.map((tag) => tag.replace(/^v/, '')).filter((value) => stable.test(value))
  if (versions.length === 0) return current
  const highest = versions.reduce((a, b) => compare(a, b) >= 0 ? a : b)
  if (compare(current, highest) > 0) return current
  const [major, minor, patch] = parts(highest)
  if (!Number.isSafeInteger(patch + 1)) throw new Error('版本号超出支持范围。')
  return `${major}.${minor}.${patch + 1}`
}

export async function prepareDesktopRelease({
  directory = process.cwd(), repository = 'matrixorigin/astra-desktop', dryRun = false,
  run = async (command, args) => (await execute(command, args, { maxBuffer: 8 * 1024 * 1024 })).stdout,
} = {}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('发布仓库格式无效。')
  const file = path.join(directory, 'package.json')
  const original = await readFile(file, 'utf8')
  const pkg = JSON.parse(original)
  parts(pkg.version)
  // Include drafts and tag-only reservations; never overwrite an occupied release version.
  const [releases, tags] = await Promise.all([
    run('gh', ['api', '--paginate', `repos/${repository}/releases`, '--jq', '.[].tag_name']),
    run('git', ['ls-remote', '--tags', `https://github.com/${repository}.git`]),
  ])
  const occupied = [...releases.split(/\r?\n/), ...tags.split(/\r?\n/).map((line) => line.split('\trefs/tags/')[1]?.replace(/\^\{\}$/, '') || '')]
  const version = nextDesktopVersion(pkg.version, occupied)
  const changed = version !== pkg.version
  if (changed && !dryRun) {
    // Do not discard another edit made while the remote version queries were in flight.
    if (await readFile(file, 'utf8') !== original) throw new Error('查询期间 package.json 已改变，请重新准备版本。')
    const temporary = `${file}.version-${randomUUID()}.tmp`
    try {
      await writeFile(temporary, `${JSON.stringify({ ...pkg, version }, null, 2)}\n`, { flag: 'wx' })
      await rename(temporary, file)
    } finally { await unlink(temporary).catch(() => undefined) }
  }
  return { previousVersion: pkg.version, version, changed, written: changed && !dryRun, repository }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { repo: { type: 'string' }, 'dry-run': { type: 'boolean' } } })
  console.log(JSON.stringify(await prepareDesktopRelease({ repository: values.repo, dryRun: values['dry-run'] }), null, 2))
}
