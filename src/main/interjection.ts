import type { ChatMessage, Conversation, LiveGuidanceStatus, SendMessageMode } from '@shared/types'
import type { AstraProcess } from './astra-process'

export function interjectionIntent(text: string, mode: SendMessageMode): 'queue' | 'guide' | 'stop' | 'redirect' | 'replace' {
  if (mode === 'queue') return 'queue'
  if (mode === 'replace') return 'replace'
  if (mode === 'redirect') return 'redirect'
  const input = text.trim()
  if (/^(?:请\s*)?(?:先\s*|立即\s*)?(?:停(?:下|下来|一下)?|停止(?:当前任务)?|别做了|取消当前任务)(?:吧)?[。！!\s]*$|^(?:please\s+)?(?:stop|stop now|cancel the current task)[.!\s]*$/iu.test(input)) return 'stop'
  if (/^(?:请)?(?:立即)?(?:改为|改做|换成|切换到)|^(?:please\s+)?(?:switch to|change direction to)\s/iu.test(input)) return 'redirect'
  if (/^(?:请)?(?:停止当前任务[，、。,:：]+|另开(?:一个)?任务[，、。,:：]+|(?:独立|新的?)任务[:：])\s*\S|^(?:please\s+)?(?:new task\s*:|stop and)\s+\S/iu.test(input)) return 'replace'
  return 'guide'
}

export function updateGuidance(message: ChatMessage, status: LiveGuidanceStatus, confirmedRetry = false): boolean {
  if (!message.guidance || message.guidance.status === 'applied' || message.guidance.status === 'returned') return false
  if (status === 'accepted' && message.guidance.status !== 'submitting'
    && !(confirmedRetry && message.guidance.status === 'unconfirmed')) return false
  if (message.guidance.status === status) return false
  message.guidance.status = status
  if (status === 'applied') message.status = 'completed'
  if (status === 'returned') message.status = 'interrupted'
  return true
}

interface GuidanceTurn {
  threadId: string
  turnId: string
  runId?: string
  process: Pick<AstraProcess, 'request'>
}

async function requestGuidance(turn: GuidanceTurn, message: ChatMessage, retry: boolean) {
  try {
    const receipt = await turn.process.request('turn/guide', {
      threadId: turn.threadId, turnId: turn.turnId, intentId: message.id, text: message.text,
    }, 17_000)
    if (receipt.intentId === message.id && receipt.status === 'accepted_remote' && typeof receipt.runId === 'string'
      && receipt.runId && (!turn.runId || turn.runId === receipt.runId)
      && Number.isSafeInteger(receipt.eventIndex) && Number(receipt.eventIndex) >= 0) {
      turn.runId ??= receipt.runId
      return { status: 'accepted' as const }
    }
  } catch (error) {
    const data = error instanceof Error
      ? (error.cause as { data?: { code?: string; attemptNotAdmitted?: boolean; blockingIntentId?: string; runId?: string } } | undefined)?.data
      : undefined
    if (typeof data?.runId === 'string' && data.runId) {
      if (turn.runId && turn.runId !== data.runId) return { status: 'unconfirmed' as const }
      turn.runId ??= data.runId
    }
    if (!retry && (data?.code === 'guidance_not_sent' || data?.attemptNotAdmitted === true)) {
      return { status: 'returned' as const, blockedBy: data.blockingIntentId }
    }
    if (data?.code === 'guidance_intent_not_admitted') return { status: 'returned' as const }
  }
  return { status: 'unconfirmed' as const }
}

export async function submitGuidance(
  turn: GuidanceTurn, input: ChatMessage, earlier: readonly ChatMessage[], isCurrent: () => boolean,
): Promise<void> {
  // Earlier returned guidance can only run after this turn. Keep later inputs behind it.
  const hasEarlierReturn = () => earlier.some((message) => message.guidance?.status === 'returned' && message.status !== 'completed')
  if (hasEarlierReturn()) {
    updateGuidance(input, 'returned')
    return
  }
  let result = await requestGuidance(turn, input, false)
  if (result.blockedBy && result.blockedBy !== input.id && isCurrent()) {
    const prior = earlier.find((message) => message.id === result.blockedBy)
    if (prior?.guidance?.turnId === turn.turnId && prior.guidance.status === 'unconfirmed') {
      const recovered = await requestGuidance(turn, prior, true)
      if (recovered.status !== 'accepted' || isCurrent()) updateGuidance(prior, recovered.status, true)
      if (recovered.status === 'accepted' && !hasEarlierReturn() && isCurrent()) {
        result = await requestGuidance(turn, input, false)
      }
    }
  }
  updateGuidance(input, result.status)
}

export function reconcileGuidance(
  message: ChatMessage, runId: string, events: readonly Record<string, unknown>[],
): void {
  let disposition: 'applied' | 'returned' | undefined
  let eventIndex: number | undefined
  for (const event of events) {
    if (event.run_id !== runId || event.intent_id !== message.id || event.delivery !== 'guide_current_run') continue
    const status = event.type === 'user_intent_applied' ? 'applied'
      : event.type === 'user_intent_returned' ? 'returned' : undefined
    if (!status) continue
    if (event.status !== status || event.content !== message.text.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
      || !Number.isSafeInteger(event.event_index) || Number(event.event_index) < 0
      || (disposition !== undefined && (disposition !== status || eventIndex !== event.event_index))) return
    disposition = status
    eventIndex = Number(event.event_index)
  }
  if (disposition) updateGuidance(message, disposition)
}

export function settleGuidance(
  conversation: Conversation, turnId: string, notAttempted: (message: ChatMessage) => boolean,
  owns: (message: ChatMessage) => boolean = () => true,
): void {
  for (const message of conversation.messages) {
    if (message.guidance?.turnId !== turnId || !owns(message)) continue
    const unsent = message.guidance.status === 'submitting' && notAttempted(message)
    updateGuidance(message, unsent ? 'returned' : 'unconfirmed')
  }
}

export function releaseReturnedGuidance(
  conversation: Pick<Conversation, 'messages'>,
  message: ChatMessage,
  turnId: string,
  outcome: 'completed' | 'failed' | 'interrupted',
): boolean {
  if (outcome === 'interrupted' || message.role !== 'user' || message.guidance?.turnId !== turnId
    || message.guidance.status !== 'returned' || message.status !== 'interrupted'
    || message.queuedFollowUpToTurnId === turnId) return false
  const index = conversation.messages.indexOf(message)
  if (index < 0) return false
  message.status = 'queued'
  message.queuedFollowUpToTurnId = turnId
  conversation.messages.splice(index, 1)
  const next = conversation.messages.findIndex((queued) => queued.status === 'queued'
    && queued.role === 'user' && queued.createdAt > message.createdAt)
  conversation.messages.splice(next < 0 ? conversation.messages.length : next, 0, message)
  return true
}

export function releaseSettledGuidance(
  conversation: Pick<Conversation, 'messages'>,
  turnId: string,
  outcome: 'completed' | 'failed' | 'interrupted',
  owns: (message: ChatMessage) => boolean,
): boolean {
  if (outcome === 'interrupted') return false
  const pending = conversation.messages.filter((message) => owns(message) && message.guidance?.turnId === turnId)
  // A later input could have reached the source turn while an earlier return
  // was arriving. Wait for all dispositions before releasing a follow-up.
  if (pending.some((message) => (
    !['applied', 'returned'].includes(message.guidance?.status ?? '')
    || (message.guidance?.status === 'returned' && message.queuedFollowUpToTurnId === turnId
      && message.status !== 'queued' && message.status !== 'completed')
  ))) return false
  let queued = false
  for (const message of pending) {
    queued = releaseReturnedGuidance(conversation, message, turnId, outcome) || queued
  }
  return queued
}

export function isReturnedGuidanceFollowUp(message: ChatMessage): boolean {
  return message.role === 'user' && message.guidance?.status === 'returned'
    && message.queuedFollowUpToTurnId === message.guidance.turnId
}

export function isAdmittedConversationMessage(message: ChatMessage): boolean {
  // Failed user input was never admitted and must not leak into a later login session as history.
  if (message.status === 'queued' || (message.role === 'user' && message.status === 'failed')) return false
  if (!message.guidance) return true
  if (message.guidance.status === 'applied') return true
  return isReturnedGuidanceFollowUp(message) && message.status === 'completed'
}
