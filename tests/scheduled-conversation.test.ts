import { describe, expect, it } from 'vitest'
import type { Conversation, ScheduledTask } from '@shared/types'
import { findScheduledConversation } from '../src/main/scheduled-conversation'

const task: ScheduledTask = {
  id: 'task', name: 'Periodic review', prompt: 'Review', workspaceId: 'workspace', model: 'test',
  permissionMode: 'prompt', schedule: { kind: 'interval', everyMinutes: 30, anchorAt: '2026-12-03T00:00:00Z' },
  enabled: true, createdAt: '2026-12-03T00:00:00Z', updatedAt: '2026-12-03T00:00:00Z', nextRunAt: '2026-12-03T00:30:00Z',
}
function chat(id: string, extra: Partial<Conversation> = {}): Conversation {
  return { id, workspaceId: 'workspace', scheduledTaskId: 'task', source: 'astra', title: id, model: 'test',
    messages: [], createdAt: '2026-12-03T00:00:00Z', updatedAt: '2026-12-03T00:00:00Z', ...extra }
}

describe('scheduled task conversation ownership', () => {
  it('uses the persisted anchor even when an older legacy chat has newer activity', () => {
    const anchor = chat('anchor')
    expect(findScheduledConversation({ ...task, conversationId: 'anchor' }, [chat('legacy', { updatedAt: '2026-12-03T12:00:00Z' }), anchor])).toBe(anchor)
  })
  it('adopts the latest matching legacy conversation once without mutating its source list', () => {
    const old = chat('old'), latest = chat('latest', { updatedAt: '2026-12-03T12:00:00Z' })
    const items = [old, latest]
    expect(findScheduledConversation(task, items)).toBe(latest)
    expect(items).toEqual([old, latest])
  })
  it('creates a replacement after the anchored conversation is removed, without resurrecting an old one', () => {
    expect(findScheduledConversation({ ...task, conversationId: 'deleted' }, [chat('old')])).toBeUndefined()
  })
  it('does not adopt unclaimed or foreign history into an owned task', () => {
    const owned = { ...task, moiOwner: 'account-a' }
    expect(findScheduledConversation(owned, [chat('unclaimed'), chat('foreign', { moiOwner: 'account-b' })])).toBeUndefined()
    const own = chat('own', { moiOwner: 'account-a' })
    expect(findScheduledConversation(owned, [own])).toBe(own)
  })
  it('keeps an archived anchor available for the next run to restore', () => {
    const archived = chat('anchor', { archivedAt: '2026-12-03T01:00:00Z' })
    expect(findScheduledConversation({ ...task, conversationId: 'anchor' }, [archived])).toBe(archived)
  })
  it.each([
    { workspaceId: 'foreign-workspace' }, { moiOwner: 'foreign-account' }, { scheduledTaskId: 'other-task' }, { source: 'codex' as const },
  ])('never reuses an unrelated conversation: %j', (extra) => {
    expect(findScheduledConversation({ ...task, conversationId: 'foreign' }, [chat('foreign', extra)])).toBeUndefined()
    expect(findScheduledConversation(task, [chat('foreign', extra)])).toBeUndefined()
  })
})
