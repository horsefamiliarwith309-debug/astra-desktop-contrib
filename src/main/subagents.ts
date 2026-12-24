import { defaultSubagentModel } from '@shared/conversation-model'
import type { ChatMessage, Conversation, ModelInfo, RunStep, SubagentHandoff, SubagentStatus, ToolCall } from '@shared/types'
import { stepDefinitionForTool } from './run-steps'

export type AstraRunSummary = {
  runId: string
  parentRunId?: string
  depth: number
  name?: string
  model?: string
  status: string
  createdAt?: string
}

export type AstraSessionInspection = {
  runs: AstraRunSummary[]
  messages: ChatMessage[]
  messagesByRunId: Map<string, ChatMessage[]>
  eventsByRunId: Map<string, JsonRecord[]>
}

type JsonRecord = Record<string, unknown>

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

function textValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(textValue).filter(Boolean).join('\n')
  const item = record(value)
  if (typeof item.text === 'string') return item.text
  if (item.content !== undefined) return textValue(item.content)
  return ''
}

function toolCalls(value: unknown): ToolCall[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry, index) => {
    const item = record(entry)
    const name = typeof item.name === 'string' ? item.name : typeof item.tool === 'string' ? item.tool : '工具调用'
    const description = textValue(item.description ?? item.arguments ?? item.input)
    return [{
      id: typeof item.id === 'string' ? item.id : `tool-${index}`,
      name,
      description,
      status: 'completed' as const,
    }]
  })
}

function transcriptMessages(items: unknown[], runId?: string): ChatMessage[] {
  return items.flatMap((entry, index) => {
    const item = record(entry)
    if (runId && item.run_id !== runId) return []
    const role = item.role === 'user' || item.role === 'assistant' ? item.role : null
    if (!role) return []
    const content = textValue(item.content)
    const tools = toolCalls(item.tool_calls)
    if (!content && tools.length === 0) return []
    const reasoning = textValue(item.reasoning)
    const steps = reasoning ? [{
      id: `reasoning-${index}`,
      kind: 'thinking' as const,
      title: '思考',
      detail: reasoning,
      status: 'completed' as const,
      startedAt: typeof item.created_at === 'string' ? item.created_at : new Date(0).toISOString(),
    }] : undefined
    return [{
      id: typeof item.source_event_id === 'string'
        ? item.source_event_id
        : `${typeof item.session_id === 'string' ? item.session_id : 'session'}:${typeof item.item_seq === 'number' ? item.item_seq : index}`,
      role,
      text: content,
      createdAt: typeof item.created_at === 'string' ? item.created_at : new Date(0).toISOString(),
      status: 'completed' as const,
      tools,
      steps,
    }]
  })
}

function eventDescription(event: JsonRecord): string {
  const args = record(event.args)
  const description = textValue(event.description ?? args.description)
  if (description) return description
  const target = textValue(args.path ?? args.file_path ?? args.url ?? args.command ?? args.query)
  const pattern = textValue(args.pattern)
  return [pattern, target].filter(Boolean).join(' · ').slice(0, 2000)
}

function liveActivityMessages(inspection: AstraSessionInspection, runId: string): ChatMessage[] {
  const transcript = inspection.messagesByRunId.get(runId) || []
  const events = inspection.eventsByRunId.get(runId) || []
  if (events.length === 0) return transcript
  const run = inspection.runs.find((item) => item.runId === runId)
  const createdAt = run?.createdAt || transcript[0]?.createdAt || new Date(0).toISOString()
  const steps: RunStep[] = events.flatMap((event, index) => {
    if (event.type !== 'tool_request') return []
    const name = typeof event.tool === 'string' ? event.tool : '工具调用'
    const definition = stepDefinitionForTool(name)
    return [{
      id: typeof event.request_id === 'string' ? event.request_id : `${runId}:event:${index}`,
      kind: definition.kind,
      title: definition.title,
      detail: eventDescription(event),
      status: 'completed' as const,
      startedAt: createdAt,
      toolName: name,
    }]
  })
  const eventTexts = events.flatMap((event, index) => {
    if (event.type !== 'text_done') return []
    const text = textValue(event.full_text ?? event.text)
    if (!text) return []
    return [{
      id: typeof event.model_item_id === 'string' ? event.model_item_id : `${runId}:text:${index}`,
      role: 'assistant' as const,
      text,
      createdAt,
      status: 'completed' as const,
      tools: [],
    }]
  })
  const users = transcript.filter((message) => message.role === 'user')
  const assistants = eventTexts.length > 0
    ? eventTexts
    : transcript.filter((message) => message.role === 'assistant').map((message) => ({ ...message }))
  if (steps.length > 0) {
    if (assistants.length === 0) {
      assistants.push({
        id: `${runId}:activity`,
        role: 'assistant',
        text: '',
        createdAt,
        status: 'completed',
        tools: [],
      })
    }
    assistants[0] = { ...assistants[0], steps }
  }
  return steps.length > 0 || eventTexts.length > 0 ? [...users, ...assistants] : transcript
}

export function parseAstraSessionInspection(value: unknown): AstraSessionInspection {
  const root = record(value)
  const runTree = record(root.run_tree)
  const runs = (Array.isArray(runTree.runs) ? runTree.runs : [])
    .flatMap((entry) => {
      const item = record(entry)
      if (typeof item.run_id !== 'string') return []
      return [{
        runId: item.run_id,
        parentRunId: typeof item.parent_run_id === 'string' ? item.parent_run_id : undefined,
        depth: typeof item.depth === 'number' ? item.depth : 0,
        name: typeof item.agent_name === 'string' ? item.agent_name : undefined,
        ...(typeof record(item.runtime).model_name === 'string' ? { model: String(record(item.runtime).model_name) } : {}),
        status: typeof item.status === 'string' ? item.status : 'running',
        createdAt: typeof item.created_at === 'string' ? item.created_at : undefined,
      }]
    })
  const transcript = record(root.transcript)
  const items = Array.isArray(transcript.items) ? transcript.items : []
  const messages = transcriptMessages(items)
  const messagesByRunId = new Map<string, ChatMessage[]>()
  for (const item of items) {
    const entry = record(item)
    if (typeof entry.run_id !== 'string') continue
    const list = messagesByRunId.get(entry.run_id) || []
    list.push(...transcriptMessages([item]))
    messagesByRunId.set(entry.run_id, list)
  }
  const eventsByRunId = new Map<string, JsonRecord[]>()
  const projections = Array.isArray(root.run_projections) ? root.run_projections : []
  for (const projection of projections) {
    const item = record(projection)
    if (typeof item.run_id !== 'string' || !Array.isArray(item.recent_events)) continue
    eventsByRunId.set(item.run_id, item.recent_events.map(record))
  }
  return { runs, messages, messagesByRunId, eventsByRunId }
}

export function subagentHandoffs(inspection: AstraSessionInspection, runId: string, parentRunId: string): SubagentHandoff[] {
  const batch = new Map(inspection.runs.filter((run) => run.parentRunId === parentRunId).map((run) => [run.runId, run]))
  if (!batch.has(runId)) return []
  const result = new Map<string, SubagentHandoff>()
  const terminal = (id: string) => {
    const child = batch.get(id)
    return child && subagentStatus(child.status) !== 'running'
  }
  const eventArray = (observer: string) => (inspection.eventsByRunId.get(observer) ?? []).map((event) =>
    typeof event.event_type === 'string' ? { ...record(event.data), type: event.event_type } : event)
  const label = (party: JsonRecord, fallback: string) => {
    const id = typeof party.run_id === 'string' ? party.run_id : fallback
    return batch.get(id)?.name || (typeof party.agent_id === 'string' ? party.agent_id : id)
  }
  for (const observer of [parentRunId, ...batch.keys()]) {
    for (const event of eventArray(observer)) {
      if (event.type !== 'agent_communication' || event.schema_version !== 'astra.agent_communication.v1') continue
      const from = record(event.from)
      const target = record(event.to)
      const to = target.kind === 'direct' ? record(target.address) : {}
      const direction = event.direction
      const id = event.message_id
      if (typeof id !== 'string' || !id || (direction !== 'received' && direction !== 'sent')) continue
      const fromRun = from.run_id
      const toRun = to.run_id
      const direct = typeof fromRun === 'string' && typeof toRun === 'string'
        && (batch.has(fromRun) || fromRun === parentRunId) && (batch.has(toRun) || toRun === parentRunId)
        && (fromRun === runId || toRun === runId)
      const broadcast = target.kind === 'broadcast' && target.delegation_id === parentRunId
        && (fromRun === runId || (direction === 'received' && observer === runId))
      if (!direct && !broadcast) continue
      const key = `${id}:${String(toRun ?? (direction === 'received' ? observer : 'broadcast'))}`
      const previous = result.get(key)
      const received = direction === 'received' || previous?.received === true
      const summary = typeof event.summary === 'string' ? event.summary.slice(0, 1000) : undefined
      result.set(key, {
        id: key,
        from: label(from, ''),
        to: direct ? label(to, '') : direction === 'received' ? label(record(event.observed_by), observer) : '',
        received,
        ...(!received && typeof toRun === 'string' && terminal(toRun) ? { unavailable: 'finished' } : {}),
        summary: summary ?? previous?.summary,
      })
    }
  }
  // Rejected delivery never enters the mailbox. Only typed tool receipts supply
  // that evidence; the absence of a received event only means unconfirmed.
  const events = eventArray(runId)
  const requests = new Map(events.flatMap((event) => {
    const args = record(event.args ?? event.arguments)
    const id = event.request_id ?? event.call_id ?? event.tool_call_id
    return event.type === 'tool_request' && args.action === 'send_message' && typeof id === 'string' && typeof args.to === 'string'
      ? [[id, args.to] as const] : []
  }))
  for (const event of events) {
    if (event.type !== 'tool_call_end' && event.type !== 'tool_result') continue
    const id = event.request_id ?? event.call_id ?? event.tool_call_id
    const to = typeof id === 'string' ? requests.get(id) : undefined
    if (!to) continue
    let receipt = record(event.result ?? event.output)
    if (typeof (event.result ?? event.output) === 'string') {
      try { receipt = record(JSON.parse(String(event.result ?? event.output))) } catch { continue }
    }
    if (receipt.action !== 'send_message' || receipt.success !== false) continue
    const unavailable = receipt.status === 'rejected' ? 'rejected' : 'unconfirmed'
    result.set(`tool:${id}`, {
      id: `tool:${id}`,
      from: batch.get(runId)?.name ?? runId,
      to: batch.get(to.split('@').at(-1) ?? '')?.name ?? to,
      received: false,
      unavailable,
      summary: typeof receipt.reason === 'string' ? receipt.reason.slice(0, 1000) : undefined,
    })
  }
  return [...result.values()].slice(-50)
}

export function subagentModelInstructions(models: ModelInfo[]): string | undefined {
  const model = defaultSubagentModel(models)
  if (!model) return undefined
  const selector = model.offeringId
    ? { kind: 'offering_id', offering_id: model.offeringId }
    : { kind: 'configured_name', model_name: model.name }
  const policy = JSON.stringify({ mode: 'fixed', selector })
  return [
    `The user's Astra Desktop default execution model for subagents is ${model.name}. This applies only when the user or an expressly selected agent configuration has not chosen another child model or requested explicit inheritance.`,
    `For agent(action=spawn), set requested_model_policy=${policy} for an otherwise unspecified child. For agent_fanout, use the same policy for each otherwise unspecified slot, preserving explicitly selected slot or group models.`,
    'Apply an explicit child selection instead of this default. A model selected for the parent conversation applies to the parent. Keep the normal rules for whether to delegate.',
  ].join(' ')
}

export function subagentStatus(value: string): SubagentStatus {
  const status = value.toLowerCase()
  if (['completed', 'complete', 'succeeded', 'success', 'finished'].includes(status)) return 'completed'
  if (['failed', 'error', 'errored'].includes(status)) return 'failed'
  if (status === 'paused') return 'paused'
  if (['cancelled', 'canceled', 'stopped', 'interrupted'].includes(status)) return 'stopped'
  return 'running'
}

export function isSubagentControlAction(description: string): boolean {
  return /^(?:Agent:\s*(?:wait|get_result|list|send_message|run_chain)\b|Send message:|Get agent result:|Running chain:)/i.test(description.trim())
}

export function messagesForRun(inspection: AstraSessionInspection, runId: string): ChatMessage[] {
  return liveActivityMessages(inspection, runId)
}

export function applySubagentInspection(
  subagent: Conversation,
  run: AstraRunSummary,
  messages: ChatMessage[],
  observedAt: string,
): boolean {
  if (!subagent.subagent) return false
  let changed = false
  const name = run.name?.trim()
  if (name && subagent.subagent.name !== name) {
    subagent.subagent.name = name
    subagent.title = name
    changed = true
  }
  if (run.model?.trim() && run.model !== subagent.subagent.resolvedModel) {
    subagent.subagent.resolvedModel = run.model
    subagent.model = run.model
    changed = true
  }
  const status = subagentStatus(run.status)
  if (subagent.subagent.status !== status) {
    subagent.subagent.status = status
    changed = true
  }
  if (subagent.subagent.runId !== run.runId || subagent.subagent.parentRunId !== run.parentRunId) {
    subagent.subagent.runId = run.runId
    subagent.subagent.parentRunId = run.parentRunId
    changed = true
  }
  if (messages.length > 0 && JSON.stringify(subagent.messages) !== JSON.stringify(messages)) {
    subagent.messages = messages
    changed = true
  }
  const result = [...messages].reverse().find((message) => message.role === 'assistant' && message.text)?.text
  if (result && subagent.subagent.result !== result) {
    subagent.subagent.result = result
    changed = true
  }
  if (status === 'failed' && !subagent.subagent.error) {
    subagent.subagent.error = '子智能体执行失败。'
    changed = true
  }
  if (status === 'completed' || status === 'failed' || status === 'stopped') {
    if (status !== 'failed' && subagent.subagent.error) {
      subagent.subagent.error = undefined
      changed = true
    }
  }
  if (changed) subagent.updatedAt = observedAt
  return changed
}

export function linkSubagentStep(steps: RunStep[] | undefined, stepId: string, subagentConversationId: string): void {
  const step = steps?.find((item) => item.id === stepId)
  if (step) step.subagentConversationId = subagentConversationId
}

export function applySubagentStatusToParentStep(parent: Conversation, subagent: Conversation, observedAt: string): boolean {
  if (!subagent.subagent) return false
  const step = parent.messages.flatMap((message) => message.steps || []).find((item) => item.id === subagent.subagent?.stepId)
  if (!step) return false
  const status = subagent.subagent.status === 'completed'
    ? 'completed'
    : subagent.subagent.status === 'running' || subagent.subagent.status === 'paused'
      ? 'running'
      : 'failed'
  if (step.status === status) return false
  step.status = status
  if (status === 'running') {
    delete step.completedAt
    delete step.durationMs
  } else {
    step.completedAt = observedAt
    step.durationMs = Math.max(0, new Date(observedAt).getTime() - new Date(step.startedAt).getTime())
  }
  return true
}
