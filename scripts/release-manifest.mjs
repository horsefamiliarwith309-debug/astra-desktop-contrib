import { execFile } from 'node:child_process'
import { access, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { assertAppArchitecture, createReleaseManifest, verifyReleaseManifest } from './release-utils.mjs'

const execute = promisify(execFile)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const releaseDir = path.join(repoRoot, 'release')
const packageJson = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'))
const { stdout: commitOutput } = await execute('git', ['rev-parse', 'HEAD'], { cwd: repoRoot })
const updateFeedUrl = process.env.ASTRA_DESKTOP_UPDATE_FEED_URL
const preview = process.env.ASTRA_DESKTOP_PREVIEW_SIGNING === '1'
const test = process.env.ASTRA_DESKTOP_UPDATE_TEST === '1'
const notarize = Boolean(updateFeedUrl) && !preview
if (updateFeedUrl) {
  const url = new URL(updateFeedUrl)
  if (test) throw new Error('本机验收构建不能配置公开更新源。')
  if (url.origin !== 'https://github.com' || !/^\/[\w.-]+\/[\w.-]+\/releases\/latest\/download\/?$/.test(url.pathname)
    || url.username || url.password || url.search || url.hash) {
    throw new Error('公开更新源必须是 GitHub Releases 的稳定版附件地址。')
  }
}

const appEntries = []
const artifactPaths = []
for (const [arch, directory] of [['arm64', 'mac-arm64'], ['x64', 'mac']]) {
  const appPath = path.join(releaseDir, directory, 'Astra Desktop.app')
  try {
    await access(path.join(appPath, 'Contents', 'Resources', 'app.asar'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    if (updateFeedUrl) throw new Error(`更新分发缺少 ${arch} 应用包。`, { cause: error })
    continue
  }
  await assertAppArchitecture(appPath, arch)
  if (notarize) await execute('xcrun', ['stapler', 'validate', appPath])
  appEntries.push({ arch, appPath })
  const baseName = `${packageJson.name}-${packageJson.version}-${arch}`
  for (const extension of updateFeedUrl || test ? ['dmg', 'zip'] : ['dmg']) {
    const artifactPath = path.join(releaseDir, `${baseName}.${extension}`)
    await access(artifactPath)
    artifactPaths.push(artifactPath)
  }
}

if (notarize) {
  const { APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER } = process.env
  if (!APPLE_API_KEY || !APPLE_API_KEY_ID || !APPLE_API_ISSUER) {
    throw new Error('正式 DMG 公证需要 APPLE_API_KEY、APPLE_API_KEY_ID 和 APPLE_API_ISSUER。')
  }
  await Promise.all(artifactPaths.filter((file) => file.endsWith('.dmg')).map(async (dmgPath) => {
    await execute('codesign', ['--verify', '--strict', dmgPath])
    const { stdout, stderr } = await execute('xcrun', [
      'notarytool', 'submit', dmgPath, '--key', APPLE_API_KEY, '--key-id', APPLE_API_KEY_ID,
      '--issuer', APPLE_API_ISSUER, '--wait', '--output-format', 'json',
    ])
    let receipt
    try {
      receipt = JSON.parse(stdout)
    } catch (error) {
      throw new Error(`无法读取 ${path.basename(dmgPath)} 的 Apple 公证回执。
${stdout}
${stderr}`, { cause: error })
    }
    if (receipt.status !== 'Accepted') {
      throw new Error(`Apple 未接受 ${path.basename(dmgPath)} 的公证。
${stdout}
${stderr}`)
    }
    await execute('xcrun', ['stapler', 'staple', dmgPath])
    await execute('xcrun', ['stapler', 'validate', dmgPath])
  }))
}

const { manifestPath } = await createReleaseManifest({
  repoRoot, releaseDir, artifactPaths, appEntries, commit: commitOutput.trim(), updateFeedUrl,
})
await verifyReleaseManifest(manifestPath)
console.log(`发布清单已生成：${manifestPath}`)
