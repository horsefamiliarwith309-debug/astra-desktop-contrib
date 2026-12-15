import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../src/shared/types'
import { collaborationInstructions, parseRoleMemoryCommand, parseWorkspaceTemplateCommand } from '../src/main/conversation-collaboration'
import { confirmedRoleSources, legacyRoleSources } from '../src/main/role-memory'

describe('workspace configuration collaboration commands', () => {
  it('parses template create, partial update and delete with bounded fields', () => {
    const created = parseWorkspaceTemplateCommand(['create', JSON.stringify({
      name: '只读验收', steps: '1. 读取文件', access: 'read-only', deliverables: '附证据的结论',
    })])
    expect(created).toEqual({ action: 'create', input: {
      name: '只读验收', steps: '1. 读取文件', roles: '', access: 'read-only', deliverables: '附证据的结论',
    } })
    expect(parseWorkspaceTemplateCommand(['update', 'template-1', '{"steps":"2. 运行检查"}']))
      .toEqual({ action: 'update', id: 'template-1', input: { steps: '2. 运行检查' } })
    expect(parseWorkspaceTemplateCommand(['delete', 'template-1'])).toEqual({ action: 'delete', id: 'template-1' })
    expect(() => parseWorkspaceTemplateCommand(['create', '{"name":"x","steps":"y","access":"bypass"}'])).toThrow('access')
    expect(() => parseWorkspaceTemplateCommand(['update', 'template-1', '{"owner":"other"}'])).toThrow('参数支持')
  })

  it('parses role memory save and requires an explicit legacy confirmation boolean', () => {
    const input = {
      roleKey: 'project:reviewer', sourceConversationId: 'conversation', sourceMessageId: 'message',
      steps: 'pnpm test', acceptance: 'all tests pass', delivery: 'evidence', confirmLegacySource: true,
    }
    expect(parseRoleMemoryCommand(['save', JSON.stringify(input)])).toEqual({ action: 'save', input })
    expect(parseRoleMemoryCommand(['delete', 'project:reviewer'])).toEqual({ action: 'delete', roleKey: 'project:reviewer' })
    expect(() => parseRoleMemoryCommand(['save', JSON.stringify({ ...input, confirmLegacySource: 'yes' })])).toThrow('布尔值')
    expect(() => parseRoleMemoryCommand(['save', JSON.stringify({ ...input, sourceMessageId: '' })])).toThrow('需要完整')
  })

  it('advertises the commands only with confirmation and readback guidance', () => {
    const instructions = collaborationInstructions()
    expect(instructions).toContain('template create')
    expect(instructions).toContain('role-memory save')
    expect(instructions).toContain('confirmLegacySource')
    expect(instructions).toContain('保存后再次 list')
  })
})

function verificationMessage(exitCode: number | null | undefined, status = 'completed'): ChatMessage {
  return {
    id: 'message-1', role: 'assistant', status: 'completed', text: '', createdAt: '2026-12-15T00:00:00.000Z', tools: [],
    steps: [{ id: 'step-1', kind: 'command', title: 'pnpm test', detail: 'pnpm test', status, exitCode, startedAt: '2026-12-15T00:00:00.000Z' }],
  } as unknown as ChatMessage
}

describe('legacy role memory sources', () => {
  it('keeps observed success on the normal path', () => {
    const messages = [verificationMessage(0)]
    expect(confirmedRoleSources('conversation', 'Conversation', messages)).toHaveLength(1)
    expect(legacyRoleSources('conversation', 'Conversation', messages)).toHaveLength(0)
  })

  it.each([null, undefined])('requires explicit confirmation when exitCode is %s', (exitCode) => {
    const messages = [verificationMessage(exitCode)]
    expect(confirmedRoleSources('conversation', 'Conversation', messages)).toHaveLength(0)
    const sources = legacyRoleSources('conversation', 'Conversation', messages)
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatchObject({ messageId: 'message-1', verification: 'legacy-requires-confirmation', commands: ['pnpm test'] })
  })

  it('rejects failed or unfinished commands instead of treating them as legacy successes', () => {
    expect(legacyRoleSources('conversation', 'Conversation', [verificationMessage(1)])).toHaveLength(0)
    expect(legacyRoleSources('conversation', 'Conversation', [verificationMessage(null, 'running')])).toHaveLength(0)
  })
})
