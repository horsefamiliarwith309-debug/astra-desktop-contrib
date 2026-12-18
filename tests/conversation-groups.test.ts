import { describe, expect, it } from 'vitest'
import type { Conversation } from '@shared/types'
import { buildConversationGroups, buildRecentConversationItems, buildScheduledConversationItems, buildWorkspaceConversationItems, conversationBranchDepth } from '../src/renderer/conversation-groups'

function conversation(id: string, overrides: Partial<Conversation> = {}): Conversation {
  return {
    id,
    workspaceId: 'workspace-a',
    title: id,
    model: 'test',
    messages: [],
    messageCount: 1,
    createdAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
    source: 'astra',
    ...overrides,
  }
}

describe('conversation grouping', () => {
  it('shows global pins across workspaces without duplicating them', () => {
    const global = conversation('global', { workspaceId: 'workspace-b', pinnedGlobal: true })
    const local = conversation('local')
    const groups = buildConversationGroups([global, local], 'workspace-a', '', false)
    expect(groups.find((group) => group.key === 'global-pins')?.items.map((item) => item.id)).toEqual(['global'])
    expect(groups.flatMap((group) => group.items).filter((item) => item.id === 'global')).toHaveLength(1)
  })

  it('keeps explicit pins and custom groups while treating side tasks as normal dated conversations', () => {
    const items = [
      conversation('pinned', { pinnedWorkspace: true }),
      conversation('grouped', { groupName: '发布' }),
      conversation('side', { sideTask: true }),
      conversation('dated'),
    ]
    const groups = buildConversationGroups(items, 'workspace-a', '', false)
    expect(groups.find((group) => group.key === 'workspace-pins')?.items.map((item) => item.id)).toEqual(['pinned'])
    expect(groups.find((group) => group.key === 'group:发布')?.items.map((item) => item.id)).toEqual(['grouped'])
    expect(groups.some((group) => group.key === 'side-tasks')).toBe(false)
    expect(groups.find((group) => group.items.some((item) => item.id === 'side'))?.items.map((item) => item.id)).toEqual(['side', 'dated'])
  })

  it('keeps archived conversations out of normal groups and scopes the archive view', () => {
    const archived = conversation('archived', { archivedAt: '2026-11-26T00:00:00.000Z' })
    const other = conversation('other', { workspaceId: 'workspace-b', archivedAt: '2026-11-26T00:00:00.000Z' })
    expect(buildConversationGroups([archived, other], 'workspace-a', '', false).flatMap((group) => group.items)).toEqual([])
    expect(buildConversationGroups([archived, other], 'workspace-a', '', true)[0].items.map((item) => item.id)).toEqual(['archived'])
  })

  it('searches global pins and current-workspace conversations together', () => {
    const global = conversation('global-match', { workspaceId: 'workspace-b', pinnedGlobal: true, title: 'Shared match' })
    const local = conversation('local-match', { title: 'Local match' })
    const hidden = conversation('hidden', { title: 'Other workspace' })
    const groups = buildConversationGroups([global, local, hidden], 'workspace-a', 'match', false)
    expect(groups[0].items.map((item) => item.id).sort()).toEqual(['global-match', 'local-match'])
  })

  it('searches message text across all workspaces', () => {
    const current = conversation('local-title', { title: 'Current title', messages: [] })
    const match = conversation('message-match', {
      title: 'Different title',
      workspaceId: 'workspace-b',
      messages: [{
        id: 'message',
        role: 'user',
        text: 'Find the deployment failure',
        createdAt: '2026-11-27T00:00:00.000Z',
        tools: [],
      }],
    })
    const hidden = conversation('hidden', { title: 'No text' })
    const groups = buildConversationGroups([current, match, hidden], 'workspace-a', 'deployment', false)
    expect(groups).toHaveLength(1)
    expect(groups[0].items.map((item) => item.id)).toEqual(['message-match'])
  })

  it('keeps global pins in their owning workspace without duplicating them', () => {
    const ownGlobal = conversation('own-global', { pinnedGlobal: true })
    const own = conversation('own')
    const otherGlobal = conversation('other-global', { workspaceId: 'workspace-b', pinnedGlobal: true })
    const archived = conversation('archived', { archivedAt: '2026-11-26T00:00:00.000Z' })

    expect(buildWorkspaceConversationItems([own, otherGlobal, ownGlobal, archived], 'workspace-a').map((item) => item.id))
      .toEqual(['own-global', 'own'])
    expect(buildWorkspaceConversationItems([own, otherGlobal, ownGlobal, archived], 'workspace-b').map((item) => item.id))
      .toEqual(['other-global'])
  })

  it('keeps the cross-workspace recent list in question order when replies finish out of order', () => {
    const older = conversation('older', { lastUserMessageAt: '2026-11-25T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z' })
    const newest = conversation('newest', { workspaceId: 'workspace-b', lastUserMessageAt: '2026-11-28T00:00:00.000Z' })
    const archived = conversation('archived', { lastUserMessageAt: '2026-11-29T00:00:00.000Z', archivedAt: '2026-11-29T01:00:00.000Z' })
    const middle = conversation('middle', { source: 'codex', resumeUnavailable: true, createdAt: '2026-11-27T00:00:00.000Z' })
    const items = [older, newest, archived, middle]

    expect(buildRecentConversationItems(items).map((item) => item.id)).toEqual(['newest', 'middle', 'older'])
    expect(items.map((item) => item.id)).toEqual(['older', 'newest', 'archived', 'middle'])
    older.lastUserMessageAt = '2026-12-01T00:00:00.000Z'
    expect(buildRecentConversationItems(items).map((item) => item.id)).toEqual(['older', 'newest', 'middle'])
  })

  it('separates scheduled conversations from the ordinary recent list in activity order', () => {
    const older = conversation('ordinary-older', { lastUserMessageAt: '2026-11-25T00:00:00.000Z' })
    const newer = conversation('ordinary-newer', { lastUserMessageAt: '2026-11-28T00:00:00.000Z' })
    const scheduledOlder = conversation('scheduled-older', { scheduledTaskId: 'task-a', lastUserMessageAt: '2026-11-26T00:00:00.000Z' })
    const scheduledNewer = conversation('scheduled-newer', { scheduledTaskId: 'task-b', lastUserMessageAt: '2026-11-29T00:00:00.000Z' })
    const archivedScheduled = conversation('scheduled-archived', { scheduledTaskId: 'task-c', archivedAt: '2026-11-30T00:00:00.000Z' })
    const items = [older, scheduledNewer, newer, scheduledOlder, archivedScheduled]

    expect(buildRecentConversationItems(items).map((item) => item.id)).toEqual(['ordinary-newer', 'ordinary-older'])
    expect(buildScheduledConversationItems(items).map((item) => item.id)).toEqual(['scheduled-newer', 'scheduled-older'])
  })

  it('returns the complete ordered recent list for incremental scrolling', () => {
    const items = Array.from({ length: 25 }, (_, index) => conversation(`conversation-${index}`, {
      lastUserMessageAt: new Date(Date.UTC(2026, 10, 27, 0, index)).toISOString(),
    }))

    const all = buildRecentConversationItems(items)
    expect(all).toHaveLength(25)
    expect(all.slice(0, 10).map((item) => item.id)).toEqual(items.slice(15).reverse().map((item) => item.id))
    expect(all.slice(0, 20)).toEqual(all.slice(0, 10).concat(all.slice(10, 20)))
    expect(new Set(all.map((item) => item.id)).size).toBe(25)
  })

  it('places each unpinned branch below its source rather than above unrelated newer conversations', () => {
    const items = [
      conversation('branch-a', { sideTask: true, parentId: 'a', updatedAt: '2026-12-03T12:00:00Z' }),
      conversation('other', { updatedAt: '2026-12-03T11:00:00Z' }),
      conversation('a', { updatedAt: '2026-12-03T10:00:00Z' }),
      conversation('nested', { sideTask: true, parentId: 'branch-a', updatedAt: '2026-12-03T12:30:00Z' }),
    ]
    expect(buildWorkspaceConversationItems(items, 'workspace-a').map((item) => item.id)).toEqual(['other', 'a', 'branch-a', 'nested'])
    const byId = new Map(items.map((item) => [item.id, item]))
    expect(conversationBranchDepth(items[0], byId)).toBe(1)
    expect(conversationBranchDepth(items[3], byId)).toBe(2)
  })

  it('honors explicitly pinned or separately grouped branches', () => {
    const items = [conversation('parent'),
      conversation('pinned', { parentId: 'parent', sideTask: true, pinnedWorkspace: true }),
      conversation('grouped', { parentId: 'parent', sideTask: true, groupName: '单独整理' }),
    ]
    expect(buildWorkspaceConversationItems(items, 'workspace-a').map((item) => item.id)).toEqual(['pinned', 'grouped', 'parent'])
    for (const item of items.slice(1)) expect(conversationBranchDepth(item, new Map(items.map((entry) => [entry.id, entry])))).toBe(0)
  })

  it('does not hide branches whose parents are archived, removed, or cyclic', () => {
    const items = [conversation('archived', { archivedAt: '2026-12-01' }),
      conversation('orphan', { sideTask: true, parentId: 'missing' }),
      conversation('archived-child', { sideTask: true, parentId: 'archived' }),
      conversation('cycle-a', { sideTask: true, parentId: 'cycle-b' }),
      conversation('cycle-b', { sideTask: true, parentId: 'cycle-a' }),
    ]
    expect(buildWorkspaceConversationItems(items, 'workspace-a').map((item) => item.id).sort()).toEqual(['archived-child', 'cycle-a', 'cycle-b', 'orphan'])
    expect(conversationBranchDepth(items[3], new Map(items.map((item) => [item.id, item])))).toBe(0)
  })
})
