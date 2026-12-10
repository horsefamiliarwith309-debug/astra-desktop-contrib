import { describe, expect, it } from 'vitest'
import type { Conversation } from '@shared/types'
import { directSubagents, SUBAGENT_TONE_COUNT, subagentTone, subagentToneAssignments } from '../src/renderer/subagent-activity'

function subagent(id: string, parentId: string | undefined, createdAt: string): Conversation {
  return {
    id,
    parentId,
    workspaceId: 'workspace-1',
    title: id,
    model: 'test-model',
    messages: [],
    createdAt,
    updatedAt: createdAt,
    subagent: {
      name: id,
      description: `${id} description`,
      status: 'running',
      stepId: `step-${id}`,
    },
  }
}

describe('directSubagents', () => {
  it('returns only direct children of the current conversation in stable creation order', () => {
    const later = subagent('agent-later', 'main', '2026-12-10T02:00:00.000Z')
    const earlier = subagent('agent-earlier', 'main', '2026-12-10T01:00:00.000Z')
    const otherParent = subagent('agent-other', 'other-main', '2026-12-10T00:00:00.000Z')
    const nested = subagent('agent-nested', 'agent-earlier', '2026-12-10T03:00:00.000Z')

    expect(directSubagents([later, otherParent, nested, earlier], 'main').map((item) => item.id)).toEqual([
      'agent-earlier',
      'agent-later',
    ])
  })

  it('returns no avatar entries when the current conversation has no direct children', () => {
    expect(directSubagents([
      subagent('agent-other', 'other-main', '2026-12-10T00:00:00.000Z'),
      subagent('agent-orphan', undefined, '2026-12-10T01:00:00.000Z'),
    ], 'main')).toEqual([])
  })

  it('uses creation time and ID rather than the input array order', () => {
    const sameTimeA = subagent('agent-a', 'main', '2026-12-10T01:00:00.000Z')
    const sameTimeB = subagent('agent-b', 'main', '2026-12-10T01:00:00.000Z')

    expect(directSubagents([sameTimeB, sameTimeA], 'main').map((item) => item.id)).toEqual(['agent-a', 'agent-b'])
    expect(directSubagents([sameTimeA, sameTimeB], 'main').map((item) => item.id)).toEqual(['agent-a', 'agent-b'])
  })
})

describe('subagentTone', () => {
  it('keeps the same subagent color stable across snapshots and ordering changes', () => {
    const original = subagentTone('agent-stable-id')
    subagentTone('another-agent')

    expect(subagentTone('agent-stable-id')).toBe(original)
    expect(original).toBeGreaterThanOrEqual(0)
    expect(original).toBeLessThan(SUBAGENT_TONE_COUNT)
  })

  it('uses only the existing semantic subagent tones', () => {
    for (const id of ['agent-a', 'agent-b', 'agent-c', 'agent-d', 'agent-e']) {
      expect(Number.isInteger(subagentTone(id))).toBe(true)
      expect(subagentTone(id)).toBeGreaterThanOrEqual(0)
      expect(subagentTone(id)).toBeLessThan(SUBAGENT_TONE_COUNT)
    }
  })
})

describe('subagentToneAssignments', () => {
  it('resolves reachable hash collisions and keeps existing assignments stable when a later agent arrives', () => {
    const first = subagent('agent-a', 'main', '2026-12-10T01:00:00.000Z')
    const colliding = subagent('agent-i', 'main', '2026-12-10T02:00:00.000Z')
    const later = subagent('agent-b', 'main', '2026-12-10T03:00:00.000Z')
    expect(subagentTone(first.id)).toBe(subagentTone(colliding.id))

    const initial = subagentToneAssignments([first, colliding])
    expect(initial.get(first.id)).not.toBe(initial.get(colliding.id))

    const extended = subagentToneAssignments([first, colliding, later])
    expect(extended.get(first.id)).toBe(initial.get(first.id))
    expect(extended.get(colliding.id)).toBe(initial.get(colliding.id))
    expect(new Set(extended.values()).size).toBe(3)
  })
})
