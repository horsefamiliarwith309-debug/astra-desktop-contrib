import { describe, expect, it } from 'vitest'
import type { ChatMessage, Conversation, FileAttachment, Workspace } from '@shared/types'
import { findConversationArtifacts } from '../src/main/conversation-artifact-search'

const workspace: Workspace = { id: 'reporting', name: '交付验收', path: '/test/reports' }

function attachment(id: string, name: string): FileAttachment {
  return { id, name, mimeType: 'text/plain', kind: 'text', size: 5, path: '/test/' + id }
}

function message(id: string, role: ChatMessage['role'], files: FileAttachment[], createdAt: string): ChatMessage {
  return { id, role, text: '', tools: [], createdAt, attachments: files }
}

function conversation(id: string, messages: ChatMessage[]): Conversation {
  const now = '2026-12-12T00:00:00Z'
  return { id, title: id, workspaceId: workspace.id, messages, model: 'test', createdAt: now, updatedAt: now }
}

describe('conversation artifact search', () => {
  it('ranks exact filename matches and keeps distinct same-name sources', () => {
    const first = attachment('one', '报告.MD')
    const second = attachment('two', '报告.md')
    const partial = attachment('three', '测试报告.md')
    const conversations = [
      conversation('earlier', [message('m1', 'assistant', [first, first, partial], '2026-12-12T00:00:00Z')]),
      conversation('newer', [message('m2', 'assistant', [second], '2026-12-12T00:01:00Z')]),
    ]
    const found = findConversationArtifacts(conversations, [workspace], '报告.ｍｄ')
    expect(found.map(({ conversationId, messageId, attachmentId }) => [conversationId, messageId, attachmentId]))
      .toEqual([['newer', 'm2', 'two'], ['earlier', 'm1', 'one'], ['earlier', 'm1', 'three']])
    expect(found[0]).toMatchObject({ workspaceName: workspace.name, name: second.name })
    expect(found[0]).not.toHaveProperty('path')
  })

  it('excludes input attachments and unavailable histories', () => {
    const input = conversation('input', [message('m1', 'user', [attachment('one', '输入.md')], '2026-12-12T00:00:00Z')])
    const unavailable = {
      ...conversation('lost', [message('m2', 'assistant', [attachment('two', '输入.md')], '2026-12-12T00:01:00Z')]),
      snapshotReadError: 'unavailable',
    }
    expect(findConversationArtifacts([input, unavailable], [workspace], '输入')).toEqual([])
  })
})
