import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { AuthInfo, ModelInfo, MoiSession } from '@shared/types'

const execute = promisify(execFile)
export const MINIMUM_ASTRA_CLI_VERSION = '0.2.15'

export interface CliResult {
  stdout: string
  stderr: string
}

interface ThreadProcess {
  request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>>
}

export function runCli(executable: string, args: string[], cwd?: string, timeout = 15_000): Promise<CliResult> {
  const pending = execute(executable, args, { cwd, timeout, maxBuffer: 4 * 1024 * 1024 })
  pending.child.stdin?.end()
  return pending
}

export async function findExecutable(): Promise<string> {
  const configured = process.env.ASTRA_DESKTOP_BIN?.trim()
  if (configured) {
    const executable = path.resolve(configured)
    try {
      await access(executable, constants.X_OK)
      return executable
    } catch (error) {
      throw new Error('ASTRA_DESKTOP_BIN 指向的 Astra CLI 不可执行。请检查路径和执行权限。', { cause: error })
    }
  }
  const home = os.homedir()
  const candidates = [
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map((directory) => path.join(directory, 'astra')),
    path.join(home, '.local/bin/astra'),
    path.join(home, '.local/share/moi/client/bin/astra'),
    '/usr/local/bin/astra',
    '/opt/homebrew/bin/astra',
  ]
  for (const candidate of new Set(candidates)) {
    try {
      await access(candidate, constants.X_OK)
      return candidate
    } catch {
      continue
    }
  }
  throw new Error('找不到 Astra CLI。请先安装 Astra CLI，或设置 ASTRA_DESKTOP_BIN 指向可执行文件。')
}

export function requireSupportedVersion(output: string): string {
  const version = output.trim().replace(/^astra\s+/i, '')
  const parts = /^(\d+)\.(\d+)\.(\d+)(?:[-+][\w.+-]+)?$/.exec(version)
  if (parts) {
    const current = parts.slice(1).map(Number)
    const minimum = MINIMUM_ASTRA_CLI_VERSION.split('.').map(Number)
    const difference = current.findIndex((part, index) => part !== minimum[index])
    if (difference < 0 || current[difference] > minimum[difference]) return version
  }
  throw new Error(`Astra CLI 版本不兼容（${parts ? version : '无法识别'}）。请安装 ${MINIMUM_ASTRA_CLI_VERSION} 或更新版本，并确认 ASTRA_DESKTOP_BIN 指向该版本。`)
}

export async function readSupportedVersion(executable: string): Promise<string> {
  const result = await runCli(executable, ['--version']).catch((error) => {
    throw new Error('无法读取 Astra CLI 版本。请确认 ASTRA_DESKTOP_BIN 指向可执行的 Astra CLI。', { cause: error })
  })
  return requireSupportedVersion(result.stdout)
}

export function cliError(error: unknown): Error {
  const stderr = typeof error === 'object' && error !== null && 'stderr' in error
    ? String((error as { stderr: unknown }).stderr)
    : ''
  const message = stderr.trim() || (error instanceof Error ? error.message : 'Astra command failed.')
  return new Error(message, { cause: error })
}

export function isProfileLoginError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /profile '[^']+' is not logged in/i.test(message)
}

export function moiCliArgs(session?: Pick<MoiSession, 'astraUrl' | 'generation' | 'generationSupported'>): string[] {
  if (!session) return []
  return [
    '--api-url', session.astraUrl,
    ...(session.generationSupported === false ? [] : ['--expected-auth-generation', session.generation]),
  ]
}

export async function supportsMoiCliGeneration(executable: string): Promise<boolean> {
  try {
    // Help only parses arguments; it does not load credentials or send a request.
    await runCli(executable, ['--expected-auth-generation', '00000000-0000-0000-0000-000000000000', '--help'])
    return true
  } catch (error) {
    if (/unexpected argument.*--expected-auth-generation/.test(cliError(error).message)) return false
    throw error
  }
}

export async function refreshCredentials(executable: string, cwd: string, session?: MoiSession): Promise<void> {
  try {
    await runCli(executable, [...moiCliArgs(session), 'refresh'], cwd, 35_000)
  } catch (error) {
    throw cliError(error)
  }
}

export async function startThreadWithAuthRecovery(
  current: ThreadProcess,
  refresh: () => Promise<void>,
): Promise<Record<string, unknown>> {
  try {
    return await current.request('thread/start', {})
  } catch (error) {
    if (!isProfileLoginError(error)) throw error
    // This error occurs before remote thread creation when a native token
    // rotation is pending. The refresh command waits for that rotation.
    await refresh()
    return current.request('thread/start', {})
  }
}

function authCommandError(operation: string, error: unknown): Error {
  const failure = error as NodeJS.ErrnoException & { stderr?: string; signal?: string }
  // Login prints the authorization URL on stderr. Retain CLI diagnostics without
  // exposing the OAuth URL, credentials, or the captured process output in IPC.
  const detail = (failure.stderr?.trim() || failure.message)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/https?:\/\/[^\s"'<>]+[?#][^\s"'<>]*/gi, '[授权链接已隐藏]')
    .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer [已隐藏]')
    .replace(/\b(access_token|refresh_token|id_token|client_secret|code_verifier)"?\s*[:=]\s*"?[^\s"',;]+/gi, '$1=[已隐藏]')
    .trim()
  const status = failure.code ?? failure.signal
  return new Error(`${operation}${status === undefined ? '' : `（${status}）`}${detail ? `。${detail}` : ''}`, { cause: error })
}

export function moiDeploymentUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch (error) {
    throw new Error('请输入完整的 Astra 部署地址，例如 https://astra.example.com。', { cause: error })
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Astra 部署地址必须只包含协议、主机、端口及部署路径。')
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('Astra 部署地址须使用 HTTPS，本机回环地址可以使用 HTTP。')
  }
  return url.href.replace(/\/+$/, '')
}

export async function readAuth(executable: string): Promise<AuthInfo> {
  const { stdout } = await runCli(executable, ['auth', 'status', '--json'])
    .catch((error) => { throw authCommandError('读取 astra auth status --json 失败', error) })
  try {
    const status = JSON.parse(stdout)
    if (status?.version !== 1) throw new Error('身份状态版本不受支持。')
    const state = status.state
    if (state === 'signed_out' || state === 'not_configured') return { state }
    if (state !== 'signed_in' && state !== 'refresh_in_progress' && state !== 'reauthentication_required') {
      throw new Error('身份状态字段不受支持。')
    }
    const { environment, astra_url: astraUrl, subject, generation } = status
    if (![environment, astraUrl, subject, generation].every((value) => typeof value === 'string' && value.trim())) {
      throw new Error('部署、账号或会话代际字段缺失。')
    }
    return { state, session: { environment, astraUrl: moiDeploymentUrl(astraUrl), subject, generation } }
  } catch (error) {
    // JSON parser diagnostics can echo invalid input, so keep the cause inside main.
    const detail = error instanceof SyntaxError ? '响应不是有效的 JSON。' : error instanceof Error ? error.message : String(error)
    throw new Error(`astra auth status --json 返回了无效的身份状态。${detail}`, { cause: error })
  }
}

export async function loginAstra(executable: string): Promise<void> {
  await runCli(executable, ['login'], undefined, 0)
    .catch((error) => { throw authCommandError('astra login 失败', error) })
}

export async function logoutMoi(executable: string): Promise<void> {
  await runCli(executable, ['logout'])
    .catch((error) => { throw authCommandError('astra logout 失败', error) })
}

export async function readModels(executable: string, deployment?: string): Promise<ModelInfo[]> {
  const args = ['model', 'list']
  if (deployment) args.unshift('--api-url', deployment)
  const { stdout } = await runCli(executable, args)
  const catalog = JSON.parse(stdout) as {
    items?: Array<{
      name: string
      offering_id?: string
      description?: string
      context_window?: number
      max_completion_tokens?: number
      supported_reasoning_efforts?: string[]
      supportedReasoningEfforts?: string[]
      reasoning_efforts?: string[]
      thinking_capability?: { supported_efforts?: string[]; supportedReasoningEfforts?: string[] } | null
      is_active?: boolean
    }>
  }
  return (catalog.items || []).filter((item) => item.is_active !== false).map((item) => {
    const capability = item.thinking_capability || {}
    const efforts = item.supported_reasoning_efforts
      || item.supportedReasoningEfforts
      || item.reasoning_efforts
      || capability.supported_efforts
      || capability.supportedReasoningEfforts
      || []
    return {
      name: item.name,
      ...(typeof item.offering_id === 'string' && item.offering_id.trim() ? { offeringId: item.offering_id } : {}),
      description: item.description || '',
      contextWindow: item.context_window || 0,
      maxCompletionTokens: item.max_completion_tokens || 0,
      reasoningEfforts: [...new Set(efforts.filter((effort): effort is string => typeof effort === 'string' && Boolean(effort)))],
      active: item.is_active !== false,
    }
  })
}
