import { describe, expect, it } from 'vitest'
import { nextMessagePrompt, readNextMessageSuggestion } from '../src/main/next-message-suggestion'
import type { ChatMessage } from '@shared/types'

function message(id: string, role: ChatMessage['role'], text: string, status: ChatMessage['status'] = 'completed'): ChatMessage {
  return { id, role, text, status, createdAt: '', tools: [] }
}

describe('next message suggestions', () => {
  const user = message('user', 'user', '整理报告')
  const reply = message('reply', 'assistant', '报告已整理。')

  it('uses only a bounded selection of admitted text from an eligible turn', () => {
    const history = Array.from({ length: 7 }, (_, index) => message(`old-${index}`, 'user', `message ${index}`))
    const toolResult = message('system', 'system', 'private diagnostic')
    const longReply = { ...reply, text: '📄'.repeat(2000) }
    const prompt = nextMessagePrompt([...history, user, toolResult, longReply], reply.id)!
    const evidence = JSON.parse(prompt.split('\n').at(-1)!)
    expect(evidence).toHaveLength(6)
    expect(evidence[0]).toEqual({ role: 'user', text: 'message 3' })
    expect(evidence.at(-1)).toEqual({ role: 'assistant', text: '📄'.repeat(1200) })
    expect(prompt).not.toContain('private diagnostic')
  })

  it('skips stale, empty, failed, and queued turns', () => {
    expect(nextMessagePrompt([user, reply], 'old')).toBeNull()
    expect(nextMessagePrompt([user, { ...reply, status: 'interrupted' }], reply.id)).toBeNull()
    expect(nextMessagePrompt([user, { ...reply, text: '' }], reply.id)).toBeNull()
    expect(nextMessagePrompt([user, reply, message('next', 'user', 'Next', 'queued')], reply.id)).toBeNull()
  })

  it('accepts one editable line from a successful tool-free result', () => {
    const response = (suggestion: string, toolCalls = 0) => JSON.stringify({
      success: true, tool_calls_count: toolCalls, text: JSON.stringify({ suggestion }),
    })
    expect(readNextMessageSuggestion(response('  请提炼报告结论。  '))).toBe('请提炼报告结论。')
    for (const invalid of ['', '一\n二', '/template', '字'.repeat(141)]) {
      expect(readNextMessageSuggestion(response(invalid))).toBeNull()
    }
    expect(readNextMessageSuggestion(response('请提炼报告结论。', 1))).toBeNull()
    expect(readNextMessageSuggestion('not JSON')).toBeNull()
  })
})
