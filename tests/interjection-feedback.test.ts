import { afterEach, describe, expect, it } from 'vitest'
import type { ChatMessage } from '../src/shared/types'
import { setUiLanguage } from '../src/shared/ui-language'
import { guidanceStatusLabel, interjectionFeedbackLabel } from '../src/renderer/interjection-feedback'

afterEach(() => setUiLanguage('zh-CN'))

describe('guidance feedback', () => {
  it('shows whether a returned input is retained, queued, submitted or failed', () => {
    const message: ChatMessage = { id: 'input', role: 'user', text: 'change direction', createdAt: '', tools: [],
      status: 'interrupted', guidance: { turnId: 'turn', status: 'returned' } }
    expect(guidanceStatusLabel(message)).toBe('未送达或未采纳，消息已保留')
    message.queuedFollowUpToTurnId = 'turn'
    message.status = 'queued'
    expect(guidanceStatusLabel(message)).toBe('已收到，消息已排队')
    expect(interjectionFeedbackLabel({ requestId: 'r', startedAt: '', visible: true, pending: false,
      receipt: { action: 'guidance', messageId: message.id } }, message)).toBe('已收到，消息已排队')
    message.status = 'completed'
    expect(guidanceStatusLabel(message)).toBe('已提交排队消息')
    message.status = 'failed'
    expect(guidanceStatusLabel(message)).toBe('插话处理遇到问题，请检查消息状态')
    message.guidance!.status = 'unconfirmed'
    expect(guidanceStatusLabel(message)).toBe('投递状态未确认，消息已保留')
  })
})
