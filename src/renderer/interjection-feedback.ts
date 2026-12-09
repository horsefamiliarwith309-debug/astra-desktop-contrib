import type { ChatMessage, InterjectionReceipt } from '@shared/types'
import { ui } from '@shared/ui-language'

export interface ComposerInterjectionFeedback {
  requestId: string
  startedAt: string
  visible: boolean
  pending: boolean
  receipt?: InterjectionReceipt
  failed?: boolean
}

export function guidanceStatusLabel(message: ChatMessage | undefined): string {
  switch (message?.guidance?.status) {
    case 'accepted': return ui("已接收，等待当前任务采纳")
    case 'applied': return ui("当前任务已采纳")
    case 'returned':
      if (message.queuedFollowUpToTurnId === message.guidance.turnId) {
        if (message.status === 'queued') return ui("已收到，消息已排队")
        if (message.status === 'completed') return ui("已提交排队消息")
        if (message.status === 'failed') return ui("插话处理遇到问题，请检查消息状态")
      }
      return ui("未送达或未采纳，消息已保留")
    case 'unconfirmed': return ui("投递状态未确认，消息已保留")
    default: return ui("已收到，正在投递到当前任务")
  }
}

export function interjectionFeedbackLabel(
  feedback: ComposerInterjectionFeedback,
  message: ChatMessage | undefined,
): string {
  if (feedback.failed) return ui("插话处理遇到问题，请检查消息状态")
  if (feedback.pending && !feedback.receipt) return ui("已收到，正在处理插话")
  switch (feedback.receipt?.action) {
    case 'stop':
      return ui("已收到停止请求")
    case 'switch':
      if (message?.interruptionDeferred && message.status === 'queued') return ui("切换请求未获确认，消息已排队")
      if (message?.status === 'completed') return ui("已提交新指令")
      return ui("已收到切换请求")
    case 'queued':
      return message?.status === 'completed' ? ui("已提交排队消息") : ui("已收到，消息已排队")
    case 'guidance':
      return guidanceStatusLabel(message)
    default:
      return ui("已收到，正在处理插话")
  }
}
