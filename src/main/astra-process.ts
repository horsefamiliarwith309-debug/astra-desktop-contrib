import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from 'node:child_process'
import { EventEmitter } from 'node:events'
import type { MoiSession, PermissionMode } from '@shared/types'
import { moiCliArgs } from './cli'
import { seatbeltExecutable } from './task-workspace'

interface PendingRequest {
  resolve: (value: Record<string, unknown>) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

type Launcher = (command: string, args: string[], options: SpawnOptionsWithoutStdio) => ChildProcessWithoutNullStreams

export class AstraProcess {
  readonly events = new EventEmitter()
  supportsActiveRunGuidance = false
  private child: ChildProcessWithoutNullStreams | null = null
  private pending = new Map<number, PendingRequest>()
  private nextId = 1
  private buffer = ''
  private stderr = ''
  private stdinError: NodeJS.ErrnoException | undefined
  private starting: Promise<void> | null = null
  readonly executable: string
  readonly cwd: string
  private readonly model: string
  private readonly launcher: Launcher
  private readonly additionalDirectories: readonly string[]
  private readonly options: { instructionsEnabled?: boolean; moiSession?: MoiSession; environment?: Record<string, string>; sandboxProfile?: string; allowedTools?: readonly string[]; disallowedTools?: readonly string[] }
  private readonly environment: Record<string, string>

  constructor(
    executable: string,
    cwd: string,
    model: string,
    launcher: Launcher = spawn,
    additionalDirectories: readonly string[] = [],
    options: { instructionsEnabled?: boolean; moiSession?: MoiSession; environment?: Record<string, string>; sandboxProfile?: string; allowedTools?: readonly string[]; disallowedTools?: readonly string[] } = {},
    environment: Record<string, string> = {},
  ) {
    this.executable = executable
    this.cwd = cwd
    this.model = model
    this.launcher = launcher
    this.additionalDirectories = additionalDirectories
    this.options = options
    this.environment = environment
  }

  async start(): Promise<void> {
    if (this.child) return
    if (this.starting) return this.starting
    this.starting = this.launch()
    try {
      await this.starting
    } finally {
      this.starting = null
    }
  }

  private async launch(): Promise<void> {
    const env = { ...process.env, ...this.options.environment, ...this.environment }
    delete env.ASTRA_CLI_AUTO_APPROVE
    const profile = this.options.sandboxProfile
    const args = serveArgs(this.model, this.additionalDirectories, this.options)
    const child = this.launcher(profile ? seatbeltExecutable : this.executable, profile ? ['-p', profile, this.executable, ...args] : args, {
      cwd: this.cwd,
      detached: Boolean(profile),
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.child = child
    this.stderr = ''
    this.stdinError = undefined
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => this.consume(chunk))
    child.stderr.on('data', (chunk: string) => {
      this.stderr += chunk
      if (!this.starting) this.stderr = this.stderr.slice(-8_000)
    })
    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      if (this.child === child) this.stdinError = error
    })
    child.on('error', (error) => {
      if (this.child === child) this.failAll(error)
    })
    // stderr can arrive after 'exit', including the CLI's argument and identity errors.
    if (profile && child.pid) {
      const group = child.pid
      child.once('exit', () => {
        try { process.kill(-group, 'SIGKILL') } catch { /* The process group has already exited. */ }
      })
    }
    child.on('close', (code, signal) => {
      if (this.child !== child) return
      this.child = null
      let exit = 'Astra exited'
      if (code !== null) exit += ` with code ${code}`
      else if (signal) exit += ` on ${signal}`
      const diagnostic = this.stderr.trim()
      const error = new Error(`${exit}.${diagnostic ? `\n${diagnostic}` : ''}`, {
        cause: { code, signal, stderr: this.stderr, stdinError: this.stdinError },
      })
      this.failAll(error)
      this.events.emit('exit', error)
    })
    const initialized = await this.request('initialize', {})
    const capabilities = initialized.capabilities as { activeRunGuidance?: unknown } | undefined
    this.supportsActiveRunGuidance = capabilities?.activeRunGuidance === true
  }

  private consume(chunk: string): void {
    this.buffer += chunk
    let newline = this.buffer.indexOf('\n')
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line) this.handleLine(line)
      newline = this.buffer.indexOf('\n')
    }
  }

  private handleLine(line: string): void {
    let frame: Record<string, unknown>
    try {
      frame = JSON.parse(line) as Record<string, unknown>
    } catch {
      return
    }
    if (typeof frame.id === 'number' && this.pending.has(frame.id)) {
      const pending = this.pending.get(frame.id)!
      this.pending.delete(frame.id)
      clearTimeout(pending.timer)
      if (frame.error) {
        const error = frame.error as { message?: string }
        pending.reject(new Error(error.message || 'Astra rejected the request.', { cause: frame.error }))
      } else {
        pending.resolve((frame.result as Record<string, unknown>) || {})
      }
      return
    }
    if (typeof frame.method === 'string') {
      this.events.emit('notification', frame.method, frame.params || {})
    }
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
  }

  request(method: string, params: Record<string, unknown>, timeoutMs = 35_000): Promise<Record<string, unknown>> {
    if (!this.child) return Promise.reject(new Error('Astra App Server is not running.'))
    const id = this.nextId++
    const message = { jsonrpc: '2.0', id, method, params }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        const detail = this.stdinError ? ` ${this.stdinError.message}` : ''
        reject(new Error(`${method} timed out.${detail}`, { cause: this.stdinError }))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.child!.stdin.write(`${JSON.stringify(message)}\n`, (error: NodeJS.ErrnoException | null | undefined) => {
        if (!error || !this.pending.has(id)) return
        if (error.code === 'EPIPE' || error.code === 'ERR_STREAM_DESTROYED' || error.code === 'ERR_STREAM_WRITE_AFTER_END') {
          // An early CLI exit can close stdin before its own diagnostic reaches stderr.
          this.stdinError = error
          return
        }
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error)
      })
    })
  }

  async stop(): Promise<void> {
    const child = this.child
    if (!child) return
    this.child = null
    this.failAll(new Error('Astra App Server stopped.'))

    let exited = false
    const exitPromise = new Promise<void>((resolve) => {
      child.once('exit', () => {
        exited = true
        resolve()
      })
    })
    const waitForExit = async (timeoutMs: number): Promise<boolean> => {
      await Promise.race([exitPromise, new Promise((resolve) => setTimeout(resolve, timeoutMs))])
      return exited
    }

    child.stdin.end()
    if (await waitForExit(800)) return
    this.signal(child, 'SIGTERM')
    if (await waitForExit(1_000)) return
    this.signal(child, 'SIGKILL')
    await waitForExit(1_000)
  }

  private signal(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void {
    if (!this.options.sandboxProfile || !child.pid) {
      child.kill(signal)
      return
    }
    try { process.kill(-child.pid, signal) } catch { /* The process group has already exited. */ }
  }
}

export interface TurnOptions {
  model: string
  permissionMode: PermissionMode
  reasoningEffort?: string
  workspaceInstructions?: string
  developerInstructions?: string
}

export function serveArgs(
  model: string,
  additionalDirectories: readonly string[] = [],
  options: { instructionsEnabled?: boolean; moiSession?: MoiSession; allowedTools?: readonly string[]; disallowedTools?: readonly string[] } = {},
): string[] {
  const allowedTools = options.allowedTools?.length === 0 ? ['__astra_internal_no_tools__'] : options.allowedTools
  return [
    ...moiCliArgs(options.moiSession),
    '--model', model,
    ...additionalDirectories.flatMap((directory) => [`--add-dir=${directory}`]),
    ...(options.instructionsEnabled === false ? ['--no-instructions'] : []),
    ...(allowedTools?.map((tool) => `--allowed-tools=${tool}`) ?? []),
    ...(options.disallowedTools?.map((tool) => `--disallowed-tools=${tool}`) ?? []),
    'serve', 'stdio',
  ]
}

export function turnParams(threadId: string, text: string, options: TurnOptions) {
  const developerInstructions = [options.developerInstructions, options.workspaceInstructions?.trim()]
    .filter((value): value is string => Boolean(value))
    .join('\n\n')
  return {
    threadId,
    input: [{ type: 'text', text }],
    model: options.reasoningEffort ? `${options.model}(thinking:${options.reasoningEffort})` : options.model,
    permissionMode: options.permissionMode,
    ...(developerInstructions ? { developerInstructions } : {}),
  }
}
