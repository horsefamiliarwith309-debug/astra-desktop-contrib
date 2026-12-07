import type { ChatMessage, Conversation, LiveGuidanceStatus, SendMessageMode } from '@shared/types'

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

export function updateGuidance(message: ChatMessage, status: LiveGuidanceStatus): boolean {
  if (!message.guidance || message.guidance.status === 'applied' || message.guidance.status === 'returned') return false
  if (message.guidance.status !== 'submitting' && status === 'accepted') return false
  if (message.guidance.status === status) return false
  message.guidance.status = status
  if (status === 'applied') message.status = 'completed'
  if (status === 'returned') message.status = 'interrupted'
  return true
}

export function settleGuidance(conversation: Conversation, turnId: string): void {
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
