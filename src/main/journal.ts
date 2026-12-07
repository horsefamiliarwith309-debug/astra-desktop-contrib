import { readFile, readdir, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ChatMessage, Conversation, ToolCall } from '@shared/types'

export interface AstraJournal {
  id: string
  title: string
  model: string
  createdAt: string
  updatedAt: string
  messages: ChatMessage[]
  sourcePath: string
}

type RunUsage = {
  prompt: number
  cacheRead: number
  cacheCreation: number
  completion: number
}

export function extendConversationFromJournal(conversation: Conversation, journal: AstraJournal): boolean {
  const existing = conversation.messages.filter((message) => (
    message.role !== 'system' && message.status !== 'queued' && message.status !== 'streaming'
  ))
  if (existing.length > journal.messages.length || !existing.every((message, index) => (
    message.role === journal.messages[index].role && message.text === journal.messages[index].text
  ))) return false

  const additions = journal.messages.slice(existing.length)
  const localIds = new Set(conversation.messages.map((message) => message.id))
  if (additions.some((message) => localIds.has(message.id))) return false

  let changed = false
  for (let index = 0; index < existing.length; index += 1) {
    const local = existing[index]
    const usage = journal.messages[index].usage
    // An older or partial journal can lack usage even when the live turn recorded it.
    if (local.role !== 'assistant' || !usage) continue
    if (local.usage?.input === usage.input && local.usage.output === usage.output) continue
    local.usage = { ...usage }
    changed = true
  }

  // Keep the local messages, including checkpoint anchors and drafts, intact.
  let insertAt = conversation.messages.length
  while (conversation.messages[insertAt - 1]?.status === 'queued') insertAt -= 1
  conversation.messages.splice(insertAt, 0, ...additions)
  if (additions.length > 0) changed = true
  if (journal.updatedAt > conversation.updatedAt) {
    conversation.updatedAt = journal.updatedAt
    changed = true
  }
  return changed
}

export function astraSessionsRoot(): string {
  return path.join(process.env.ASTRA_LOCAL_STATE_ROOT?.trim() || path.join(os.homedir(), '.astra'), 'sessions', 'v1')
}

export function isAstraJournalPath(filePath: string): boolean {
  const segments = path.relative(astraSessionsRoot(), filePath).split(path.sep)
  return segments.length === 4 && segments[0] === 'users' && segments[2] === 'sessions' && segments[3].endsWith('.jsonl')
}

export async function findAstraJournal(sessionId: string): Promise<string | null> {
  const usersRoot = path.join(astraSessionsRoot(), 'users')
  let users: string[]
  try {
    users = await readdir(usersRoot)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return null
  }
  for (const user of users) {
    const candidate = path.join(usersRoot, user, 'sessions', `${path.basename(sessionId)}.jsonl`)
    try {
      if (!(await stat(candidate)).isFile()) throw new Error('Astra journal is not a regular file.')
      return candidate
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code || '')) throw error
    }
  }
  return null
}

export async function listAstraJournals(): Promise<string[]> {
  const usersRoot = path.join(astraSessionsRoot(), 'users')
  const files: Array<{ filePath: string; mtimeMs: number }> = []
  let users: string[]
  try {
    users = await readdir(usersRoot)
  } catch {
    return []
  }
  for (const user of users) {
    const sessionsRoot = path.join(usersRoot, user, 'sessions')
    let entries: string[]
    try {
      entries = await readdir(sessionsRoot)
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.endsWith('.jsonl')) continue
      const filePath = path.join(sessionsRoot, entry)
      try {
        const info = await stat(filePath)
        if (info.isFile()) files.push({ filePath, mtimeMs: info.mtimeMs })
      } catch {
        continue
      }
    }
  }
  return files.sort((a, b) => b.mtimeMs - a.mtimeMs).map((entry) => entry.filePath)
}

export function resolveAstraJournalSelection(available: string[], selected: unknown): string[] {
  if (!Array.isArray(selected) || selected.some((item) => typeof item !== 'string')) {
    throw new Error('请选择要导入的 Astra 会话。')
  }
  const selectedPaths = new Set(selected)
  return available.filter((filePath) => selectedPaths.has(filePath))
}

export async function readAstraJournal(
  filePath: string,
  { strict = false, includeEmptySession = false } = {},
): Promise<AstraJournal | null> {
  let raw: string
  try {
    raw = await readFile(filePath, 'utf8')
  } catch (error) {
    if (strict) throw error
    return null
  }

  const id = path.basename(filePath, '.jsonl')
  const messages: ChatMessage[] = []
  const usageByTurn = new Map<number, { input: number; output: number }>()
  const previousUsageByRun = new Map<string, RunUsage>()
  let createdAt = new Date(0).toISOString()
  let updatedAt = createdAt
  let title = `Astra ${id.slice(0, 8)}`
  let model = 'deepseek-v4.1-flash'
  let sawCompleteTurn = false
  let sawMatchingHeader = false
  let sawOtherEvent = false

  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    let event: Record<string, unknown> | null
    try {
      event = record(JSON.parse(line))
    } catch (error) {
      if (strict) throw error
      continue
    }
    if (!event) {
      if (strict) throw new Error('Invalid Astra journal event.')
      continue
    }
    if (event.type === 'session_start' && event.session_id === id) sawMatchingHeader = true
    else sawOtherEvent = true
    const timestamp = stringValue(event.ts) || new Date().toISOString()
    if (timestamp) {
      if (createdAt.startsWith('1970-')) createdAt = timestamp
      updatedAt = timestamp
    }

    if (event.type === 'pipeline_feedback') {
      const turn = numberValue(event.turn)
      const metadata = record(event.metadata)
      const runtime = record(metadata?.runtime_feedback)
      const snapshot = runUsageSnapshot(runtime?.run_usage)
      if (turn !== null && snapshot) {
        const runId = stringValue(record(runtime?.identity)?.run_id) || 'legacy'
        const delta = runUsageDelta(snapshot, previousUsageByRun.get(runId))
        previousUsageByRun.set(runId, snapshot)
        const current = usageByTurn.get(turn) || { input: 0, output: 0 }
        current.input += delta.prompt + delta.cacheRead + delta.cacheCreation
        current.output += delta.completion
        usageByTurn.set(turn, current)
      }
      continue
    }

    if (event.type === 'turn') {
      sawCompleteTurn = true
      const turn = numberValue(event.turn)
      const feedbackUsage = turn === null ? undefined : usageByTurn.get(turn)
      const usage = feedbackUsage ?? completedTurnUsage(event)
      if (turn !== null) usageByTurn.delete(turn)
      const userInput = stringValue(event.user_input)
      const assistantOutput = stringValue(event.assistant_output)
      const turnModel = stringValue(event.model)
      if (turnModel) model = turnModel
      if (userInput) {
        messages.push(message(`${id}-${messages.length + 1}-user`, 'user', userInput, timestamp))
        if (title.startsWith('Astra ')) title = userInput.slice(0, 80)
      }
      const tools: ToolCall[] = []
      for (const rawCall of Array.isArray(event.tool_calls) ? event.tool_calls : []) {
        const call = record(rawCall)
        if (!call) continue
        const name = stringValue(call.name) || 'tool'
        const args = stringValue(call.args_full)
        tools.push({
          id: stringValue(call.tool_call_id) || `${id}-tool-${tools.length + 1}`,
          name,
          description: toolDescription(args),
          status: call.ok === false ? 'failed' : 'completed',
          durationMs: typeof call.ms === 'number' ? call.ms : undefined,
        })
      }
      if (assistantOutput || tools.length > 0) {
        messages.push({
          ...message(`${id}-${messages.length + 1}-assistant`, 'assistant', assistantOutput || '', timestamp, turnModel || model),
          tools,
          usage: usage ? { input: usage.input, output: usage.output } : undefined,
        })
      }
      continue
    }

    if (event.type !== 'transcript_item' || sawCompleteTurn) continue
    const transcript = record(event.transcript_item)
    const item = record(transcript?.message)
    const role = item?.role
    const content = stringValue(item?.content)
    if ((role !== 'user' && role !== 'assistant') || !content) continue
    messages.push(message(`${id}-${messages.length + 1}-${role}`, role, content, timestamp))
  }

  if (messages.length === 0 && !(includeEmptySession && sawMatchingHeader && !sawOtherEvent)) return null
  return { id, title, model, createdAt, updatedAt, messages, sourcePath: filePath }
}

function message(id: string, role: 'user' | 'assistant', text: string, createdAt: string, model?: string): ChatMessage {
  return { id, role, text, createdAt, status: 'completed', tools: [], ...(model ? { model } : {}) }
}

function runUsageSnapshot(value: unknown): RunUsage | null {
  const usage = record(value)
  if (!usage) return null
  const prompt = numberValue(usage.prompt)
  const completion = numberValue(usage.completion)
  const cacheRead = numberValue(usage.cache_read)
  const cacheCreation = numberValue(usage.cache_creation)
  if (prompt === null || completion === null || prompt < 0 || completion < 0) return null
  if ((usage.cache_read !== undefined && cacheRead === null) || (cacheRead ?? 0) < 0) return null
  if ((usage.cache_creation !== undefined && cacheCreation === null) || (cacheCreation ?? 0) < 0) return null
  return { prompt, completion, cacheRead: cacheRead ?? 0, cacheCreation: cacheCreation ?? 0 }
}

function completedTurnUsage(event: Record<string, unknown>): ChatMessage['usage'] {
  const usage = runUsageSnapshot({
    prompt: event.tokens_in,
    completion: event.tokens_out,
    cache_read: event.cache_read_tokens,
    cache_creation: event.cache_creation_tokens,
  })
  return usage ? { input: usage.prompt + usage.cacheRead + usage.cacheCreation, output: usage.completion } : undefined
}

function runUsageDelta(current: RunUsage, previous?: RunUsage): RunUsage {
  if (!previous) return current
  if (
    current.prompt < previous.prompt
    || current.cacheRead < previous.cacheRead
    || current.cacheCreation < previous.cacheCreation
    || current.completion < previous.completion
  ) return current
  return {
    prompt: current.prompt - previous.prompt,
    cacheRead: current.cacheRead - previous.cacheRead,
    cacheCreation: current.cacheCreation - previous.cacheCreation,
    completion: current.completion - previous.completion,
  }
}

function toolDescription(raw: string | null): string {
  if (!raw) return ''
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    return stringValue(value.command) || stringValue(value.description) || raw.slice(0, 160)
  } catch {
    return raw.slice(0, 160)
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
