import { execFile, spawn } from 'node:child_process'
import { mkdtemp, open, rmdir, unlink, type FileHandle } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { MoiSession, SubagentAction } from '@shared/types'
import { moiDeploymentUrl } from './cli'

const execute = promisify(execFile)
const CREDENTIAL_LIMIT = 32 * 1024
const API_TIMEOUT_MS = 20_000

type SubagentCommand = Exclude<SubagentAction, { action: 'retry' }>
export type SubagentReceipt = 'accepted' | 'paused' | 'resumed' | 'stopping' | 'stopped'

async function astraBearer(executable: string, session: MoiSession): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'astra-subagent-credential-'))
  const pipe = path.join(dir, 'credential')
  let anchor: FileHandle | undefined
  let reader: FileHandle | undefined
  let writer: FileHandle | undefined
  try {
    await execute('/usr/bin/mkfifo', ['-m', '600', pipe])
    anchor = await open(pipe, 'r+')
    reader = await open(pipe, 'r')
    writer = await open(pipe, 'w')
    await unlink(pipe)
    await anchor.close()
    anchor = undefined

    // Astra requires a real FIFO inherited on a private descriptor. No credential
    // data travels through stdout, command arguments, the renderer, or a file.
    const child = spawn(executable, ['auth', 'credential', '--target', 'astra', '--generation', session.generation, '--output-fd', '3'], {
      stdio: ['ignore', 'ignore', 'ignore', writer.fd],
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), API_TIMEOUT_MS)
    const completion = new Promise<boolean>((resolve) => {
      child.once('error', () => resolve(false))
      child.once('close', (code) => resolve(code === 0))
    }).finally(() => clearTimeout(timer))
    await writer.close()
    writer = undefined
    const chunks: Buffer[] = []
    try {
      let size = 0
      const stream = reader.createReadStream({ autoClose: false })
      for await (const chunk of stream) {
        size += chunk.length
        if (size > CREDENTIAL_LIMIT) {
          child.kill('SIGKILL')
          throw new Error('invalid credential size')
        }
        chunks.push(chunk)
      }
      if (!await completion) throw new Error('credential helper failed')
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (value.version !== 1 || value.environment !== session.environment || value.subject !== session.subject
        || value.generation !== session.generation || moiDeploymentUrl(value.endpoint) !== session.astraUrl
        || !Number.isFinite(value.expires_at) || value.expires_at * 1000 <= Date.now()
        || typeof value.access_token !== 'string' || !/^[!-~]+$/.test(value.access_token)) {
        throw new Error('credential binding mismatch')
      }
      return value.access_token
    } finally {
      for (const chunk of chunks) chunk.fill(0)
    }
  } catch {
    throw new Error('当前 Astra 登录无法授权单个子智能体操作。')
  } finally {
    await Promise.allSettled([anchor?.close(), reader?.close(), writer?.close(), unlink(pipe)])
    await rmdir(dir).catch(() => undefined)
  }
}

export async function controlSubagent(input: {
  executable: string
  session: MoiSession
  sessionId: string
  parentRunId: string
  runId: string
  command: SubagentCommand
  isCurrent: () => boolean
}): Promise<SubagentReceipt> {
  const { executable, session, sessionId, parentRunId, runId, command, isCurrent } = input
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(runId) || runId === parentRunId) {
    throw new Error('子智能体运行标识无效。')
  }
  const token = await astraBearer(executable, session)
  const runUrl = `${session.astraUrl}/chat/runs/${runId}`
  async function request(url: string, method: string, body?: object) {
    if (!isCurrent()) throw new Error('子智能体所属会话已变更，请重新打开详情。')
    let response: Response
    try {
      response = await fetch(url, {
        method, redirect: 'error', signal: AbortSignal.timeout(API_TIMEOUT_MS),
        headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
    } catch {
      throw new Error('无法确认 Astra 是否接受了子智能体操作，请查看运行状态。')
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      if (response.status === 404 || response.status === 405 || response.status === 501) {
        throw new Error('当前 Astra 运行时无法操作这个子智能体。')
      }
      if (response.status === 409) throw new Error('子智能体当前状态不接受此操作。')
      throw new Error(`Astra 拒绝了子智能体操作（HTTP ${response.status}）。`)
    }
    return response.json().catch(() => { throw new Error('Astra 未返回有效的子智能体操作回执。') })
  }
  const activeStatuses = ['running', 'pending', 'waiting_input', 'waiting_approval', 'resuming']
  const observed = await request(runUrl, 'GET')
  const expectedStatuses = command.action === 'resume'
    ? ['paused']
    : command.action === 'terminate' ? [...activeStatuses, 'paused'] : activeStatuses
  if (!observed || observed.run_id !== runId || observed.session_id !== sessionId || observed.parent_run_id !== parentRunId
    || !expectedStatuses.includes(observed.status)) {
    throw new Error(command.action === 'resume'
      ? '无法确认所选子智能体已在原会话中暂停。'
      : '无法确认所选子智能体仍在原会话中运行。')
  }
  if (command.action === 'guide') {
    const receipt = await request(`${runUrl}/intents`, 'POST', {
      intent_id: command.intentId, delivery: 'guide_current_run', input: { content: command.text },
    })
    if (receipt?.run_id !== runId || receipt.intent_id !== command.intentId || receipt.status !== 'accepted_remote'
      || !Number.isSafeInteger(receipt.event_index) || receipt.event_index < 0) {
      throw new Error('Astra 未返回有效的子智能体操作回执。')
    }
    return 'accepted'
  }
  if (command.action === 'stop') {
    const receipt = await request(`${runUrl}/pause`, 'POST')
    if (receipt?.run_id !== runId || receipt.status !== 'paused' || receipt.previous_status !== observed.status) {
      throw new Error('Astra 未返回有效的子智能体暂停回执。')
    }
    return 'paused'
  }
  if (command.action === 'resume') {
    const receipt = await request(`${runUrl}/resume`, 'POST')
    if (receipt?.run_id !== runId || !['running', 'resuming'].includes(receipt.status) || receipt.previous_status !== 'paused') {
      throw new Error('Astra 未返回有效的子智能体恢复回执。')
    }
    return 'resumed'
  }
  const receipt = await request(runUrl, 'DELETE')
  if (receipt?.run_id !== runId || typeof receipt.execution_settled !== 'boolean') {
    throw new Error('Astra 未返回有效的子智能体操作回执。')
  }
  if (receipt.execution_settled) {
    if (!['cancelled', 'canceled', 'stopped', 'interrupted'].includes(receipt.status)) {
      throw new Error('子智能体已结束，请查看最终状态。')
    }
    return 'stopped'
  }
  return 'stopping'
}
