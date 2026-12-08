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

export function updateGuidance(message: ChatMessage, status: LiveGuidanceStatus, reconciled = false): boolean {
  if (!message.guidance || message.guidance.status === 'applied' || message.guidance.status === 'returned') return false
  if (status === 'accepted' && message.guidance.status !== 'submitting'
    && !(reconciled && message.guidance.status === 'unconfirmed')) return false
  if (message.guidance.status === status) return false
  message.guidance.status = status
  if (status === 'applied') message.status = 'completed'
  if (status === 'returned') message.status = 'interrupted'
  return true
}

type GuidanceTarget = {
  threadId: string
  turnId: string
  runId?: string
  process: Pick<AstraProcess, 'request'>
}

/** Submit once, or reconcile one earlier intent before retrying an unsent input. */
export async function deliverGuidance(
  message: ChatMessage,
  target: GuidanceTarget,
  messages: readonly ChatMessage[],
  owns: (message: ChatMessage) => boolean,
  isActive: () => boolean,
): Promise<void> {
  if (message.guidance?.status !== 'submitting') {
    // This delivery has not started: settlement may have marked a message
    // waiting in the serial chain unconfirmed before the chain reached it.
    if (message.guidance?.status === 'unconfirmed' && !isActive()) updateGuidance(message, 'returned')
    return
  }
  if (!isActive()) {
    updateGuidance(message, 'returned')
    return
  }
  // A returned earlier input is a follow-up. Sending a later input live would
  // reverse their order when that follow-up is eventually run.
  let found = false
  for (const prior of messages) {
    if (prior === message) { found = true; break }
    if (owns(prior) && prior.guidance?.turnId === target.turnId
      && prior.guidance.status === 'returned' && prior.status !== 'completed') {
      updateGuidance(message, 'returned')
      return
    }
  }
  if (!found) return

  async function attempt(input: ChatMessage, retry: boolean): Promise<{ confirmed?: boolean; blocker?: string }> {
    try {
      const receipt = await target.process.request('turn/guide', {
        threadId: target.threadId, turnId: target.turnId, intentId: input.id, text: input.text,
      }, 17_000)
      const confirmed = receipt.intentId === input.id && receipt.status === 'accepted_remote'
        && typeof receipt.runId === 'string' && Number.isSafeInteger(receipt.eventIndex)
        && Number(receipt.eventIndex) >= 0 && (!target.runId || target.runId === receipt.runId)
      if (confirmed && typeof receipt.runId === 'string') target.runId ??= receipt.runId
      if (!retry || isActive()) updateGuidance(input, confirmed ? 'accepted' : 'unconfirmed', retry)
      return { confirmed }
    } catch (error) {
      const data = error instanceof Error
        ? (error.cause as { data?: { code?: string; attemptNotAdmitted?: boolean; blockingIntentId?: string; runId?: string } } | undefined)?.data
        : undefined
      if (typeof data?.runId === 'string' && !target.runId) target.runId = data.runId
      if (!retry && data?.attemptNotAdmitted === true && typeof data.blockingIntentId === 'string') {
        return { blocker: data.blockingIntentId }
      }
      const returned = data?.code === 'guidance_intent_not_admitted'
        || (!retry && (data?.code === 'guidance_not_sent' || data?.attemptNotAdmitted === true))
      updateGuidance(input, returned ? 'returned' : 'unconfirmed')
      return {}
    }
  }

  const first = await attempt(message, false)
  if (!first.blocker) return
  const prior = messages.find((candidate) => candidate.id === first.blocker && owns(candidate))
  const returned = (input: ChatMessage) => input.guidance?.status === 'returned'
  if (prior && prior.guidance?.turnId === target.turnId && !returned(prior) && isActive()) {
    const recovered = await attempt(prior, true)
    if (recovered.confirmed && !returned(prior) && isActive()) {
      const next = await attempt(message, false)
      if (!next.blocker) return
    }
  }
  // Neither rejected attempt reached the Server. Keep it as a follow-up;
  // the earlier intent remains unconfirmed if reconciliation did not succeed.
  updateGuidance(message, 'returned')
}

export function settleGuidance(conversation: Pick<Conversation, 'messages'>, turnId: string): void {
  for (const message of conversation.messages) {
    if (message.guidance?.turnId === turnId) updateGuidance(message, 'unconfirmed')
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
  // Live guidance appears beside the source turn. Append to the queue when it becomes eligible.
  conversation.messages.splice(index, 1)
  conversation.messages.push(message)
  return true
}

/** Keep follow-ups in order until all earlier delivery outcomes are known. */
export function releaseReturnedGuidances(
  conversation: Pick<Conversation, 'messages'>,
  turnId: string,
  outcome: 'completed' | 'failed' | 'interrupted',
  owns: (message: ChatMessage) => boolean,
): boolean {
  if (outcome === 'interrupted') return false
  const pending = conversation.messages.filter((message) => owns(message) && message.guidance?.turnId === turnId)
  for (const message of pending) {
    if (message.guidance?.status !== 'applied' && message.guidance?.status !== 'returned') return false
    if (message.guidance.status === 'returned' && message.queuedFollowUpToTurnId === turnId
      && message.status !== 'queued' && message.status !== 'completed') return false
  }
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
  if (message.status === 'queued') return false
  if (!message.guidance) return true
  if (message.guidance.status === 'applied') return true
  return isReturnedGuidanceFollowUp(message) && message.status === 'completed'
}
