import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isPathInside } from './document-preview'

const TIMEOUT = 125_000
const MAX_OUTPUT = 24_000
const profileId = /^[a-z][a-z\d-]{0,47}$/

type Profile = { id: string; entry: string; args: string[] }
type Evidence = {
  build: string
  checks: Array<{ name: string; passed: boolean; width: number; height: number; actual?: string }>
  screenshots: string[]
}

export async function readLocalUiProfiles(workspace: string): Promise<Profile[]> {
  const root = await realpath(workspace)
  const config = await realpath(path.join(root, '.astra', 'ui-checks.json'))
  if (!isPathInside(root, config) || (await stat(config)).size > 40_000) throw new Error('本地界面验收配置无效。')
  const data = JSON.parse(await readFile(config, 'utf8'))
  if (data?.version !== 1 || !Array.isArray(data.checks) || data.checks.length > 20) throw new Error('本地界面验收配置无效。')
  const ids = new Set<string>()
  return data.checks.map((profile: Profile) => {
    if (!profile || typeof profile.id !== 'string' || !profileId.test(profile.id) || ids.has(profile.id)
      || typeof profile.entry !== 'string' || path.isAbsolute(profile.entry) || !/\.(?:mjs|cjs)$/.test(profile.entry)
      || !Array.isArray(profile.args) || profile.args.length > 12
      || profile.args.some((arg) => typeof arg !== 'string' || arg.length > 300)) {
      throw new Error('本地界面验收配置无效。')
    }
    ids.add(profile.id)
    return profile
  })
}

export async function verifyLocalUi(input: {
  project: string
  evidenceRoot: string
  profileId: string
  signal?: AbortSignal
  publish: (artifact: string) => Promise<unknown>
}) {
  const root = await realpath(input.project)
  const profile = (await readLocalUiProfiles(root)).find((item) => item.id === input.profileId)
  if (!profile) throw new Error('本地界面验收用例不存在。')
  const entry = await realpath(path.join(root, profile.entry))
  if (!isPathInside(root, entry) || !(await stat(entry)).isFile()) throw new Error('验收脚本必须位于当前项目内。')
  input.signal?.throwIfAborted()
  await mkdir(input.evidenceRoot, { recursive: true, mode: 0o700 })
  const output = await mkdtemp(path.join(await realpath(input.evidenceRoot), profile.id + '-'))
  const sandbox = path.join(output, 'sandbox')
  await mkdir(sandbox, { mode: 0o700 })
  const env = {
    PATH: process.env.PATH,
    ELECTRON_RUN_AS_NODE: '1',
    HOME: sandbox,
    TMPDIR: sandbox,
    ASTRA_UI_CHECK_OUTPUT: output,
    ASTRA_LOCAL_STATE_ROOT: path.join(sandbox, 'state'),
    ASTRA_DESKTOP_USER_DATA: path.join(sandbox, 'desktop'),
    MOI_AUTH_DIR: path.join(sandbox, 'moi'),
    CODEX_HOME: path.join(sandbox, 'codex'),
  }
  const outcome = await new Promise<{ code: number | null; error: string; log: string }>((resolve) => {
    const child = spawn(process.execPath, [entry, ...profile.args], { cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let log = ''
    let error = ''
    const append = (value: Buffer) => { log = (log + value.toString()).slice(-MAX_OUTPUT) }
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    const stop = (reason: string) => {
      error ||= reason
      if (child.pid) try { process.kill(-child.pid, 'SIGKILL') } catch { /* Process group has exited. */ }
    }
    const cancel = () => stop('验收已取消。')
    const timeout = setTimeout(() => stop('本地界面验收超时。'), TIMEOUT)
    input.signal?.addEventListener('abort', cancel, { once: true })
    if (input.signal?.aborted) cancel()
    child.on('error', (cause) => { error = cause.message })
    child.on('close', (code) => {
      clearTimeout(timeout)
      input.signal?.removeEventListener('abort', cancel)
      resolve({ code, error, log })
    })
  })
  input.signal?.throwIfAborted()
  let evidence: Evidence | undefined
  let evidenceError = ''
  try {
    const manifest = await realpath(path.join(output, 'result.json'))
    if (path.dirname(manifest) !== output || (await stat(manifest)).size > 64_000) throw new Error()
    const value = JSON.parse(await readFile(manifest, 'utf8')) as Evidence
    if (typeof value.build !== 'string' || value.build.length > 160 || !Array.isArray(value.checks) || !value.checks.length
      || value.checks.length > 80 || value.checks.some((row) =>
        !row || typeof row.name !== 'string' || typeof row.passed !== 'boolean'
        || !Number.isInteger(row.width) || row.width < 1 || !Number.isInteger(row.height) || row.height < 1
        || (row.actual !== undefined && typeof row.actual !== 'string'))
      || !Array.isArray(value.screenshots) || value.screenshots.length > 8) throw new Error()
    evidence = value
  } catch {
    evidenceError = '验收程序未生成有效的结果记录。'
  }
  const screenshots: string[] = []
  const screenshotErrors: string[] = []
  for (const filename of [...new Set(evidence?.screenshots ?? [])]) {
    if (typeof filename !== 'string' || !/^[\w.-]+\.png$/.test(filename)) continue
    const file = await realpath(path.join(output, filename)).catch(() => '')
    if (file && path.dirname(file) === output && (await stat(file)).isFile()) {
      try {
        await input.publish(file)
        screenshots.push(filename)
      } catch {
        screenshotErrors.push(filename)
      }
    }
  }
  const passed = outcome.code === 0 && !outcome.error && !screenshotErrors.length && Boolean(evidence?.checks.every((row) => row.passed))
  const report = path.join(output, 'ui-verification.md')
  const checks = (evidence?.checks ?? []).map((row) => [
    '- ' + (row.passed ? 'PASS' : 'FAIL') + ' · ' + row.width + '×' + row.height + ' · ' + row.name.slice(0, 500),
    row.actual ? '  ' + row.actual.slice(0, 1200) : '',
  ].filter(Boolean).join('\n'))
  await writeFile(report, [
    '# 本地界面验收 · ' + profile.id, '',
    '- 构建 ' + (evidence?.build || '未确认'),
    '- 结果 ' + (passed ? 'PASS' : 'FAIL'),
    '- 退出码 ' + String(outcome.code), '',
    outcome.error || evidenceError, ...checks, '',
    ...(screenshotErrors.length ? ['## 截图发布失败', ...screenshotErrors.map((filename) => '- ' + filename)] : []),
    ...(screenshots.length ? ['## 截图', ...screenshots.map((filename) => '- ' + filename)] : []),
    ...(outcome.log ? ['', '## 程序输出', ...outcome.log.split('\n').map((line) => '    ' + line)] : []),
  ].join('\n'), { mode: 0o600, flag: 'wx' })
  await input.publish(report)
  return { passed, build: evidence?.build ?? null, checks: evidence?.checks ?? [], screenshots, error: outcome.error || evidenceError || null }
}
