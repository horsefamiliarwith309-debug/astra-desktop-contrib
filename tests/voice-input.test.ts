import { describe, expect, it } from 'vitest'
import { insertVoiceTranscript, voiceTranscriptInsertion } from '../src/renderer/voice-input'

describe('voice transcript insertion', () => {
  it('appends consecutive transcripts without overwriting, adding newlines or reusing a stale caret', () => {
    const first = voiceTranscriptInsertion('', '第一句。')
    const second = voiceTranscriptInsertion(first.text, '第二句。', first.caret, first.caret)
    const third = voiceTranscriptInsertion(second.text, '第三句。', second.caret, second.caret)
    expect(third.text).toBe('第一句。第二句。第三句。')
    expect(third.caret).toBe(third.text.length)
  })

  it('inserts at the cursor without adding separators', () => {
    expect(insertVoiceTranscript('开头结尾', '语音内容', 2, 2)).toBe('开头语音内容结尾')
  })

  it('preserves existing whitespace around the insertion point', () => {
    expect(insertVoiceTranscript('开头\n\n结尾', '语音内容', 4, 4)).toBe('开头\n\n语音内容结尾')
  })

  it('replaces only an explicitly selected range', () => {
    expect(insertVoiceTranscript('保留上一句，替换这句', '新内容', 6, 10)).toBe('保留上一句，新内容')
  })

  it('does not add blank lines around an empty draft', () => {
    expect(insertVoiceTranscript('', '语音内容')).toBe('语音内容')
  })

  it('preserves the draft when the transcript is empty', () => {
    expect(insertVoiceTranscript('保留原文', '   ')).toBe('保留原文')
  })
})
