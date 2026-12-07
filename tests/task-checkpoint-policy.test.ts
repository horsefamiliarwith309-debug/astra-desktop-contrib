import { describe, expect, it } from 'vitest'
import type { RunStep, RunStepKind } from '@shared/types'
import { shouldCreateStepCheckpoint, stepCheckpointLabel } from '../src/main/task-checkpoint-policy'

function step(kind: RunStepKind, id: string, detail = ''): RunStep {
  return { id, kind, title: kind, detail, status: 'completed', startedAt: '2026-12-04T00:00:00Z', completedAt: '2026-12-04T00:00:01Z' }
}

describe('intermediate checkpoint policy', () => {
  it('creates a recovery point after an edit and verification phase', () => {
    const steps = [step('edit', 'edit'), step('command', 'verify', 'pnpm test')]
    expect(shouldCreateStepCheckpoint(steps)).toBe(true)
  })

  it('does not checkpoint short read-only or unverified edit bursts', () => {
    expect(shouldCreateStepCheckpoint([step('read', 'read'), step('search', 'search')])).toBe(false)
    expect(shouldCreateStepCheckpoint([step('edit', 'edit'), step('edit', 'edit-2')])).toBe(false)
    expect(shouldCreateStepCheckpoint([step('command', 'verify', 'pnpm test')])).toBe(false)
  })

  it('creates a boundary when investigation moves into implementation', () => {
    const steps = [step('read', 'read'), step('search', 'search'), step('edit', 'edit')]
    expect(shouldCreateStepCheckpoint(steps)).toBe(true)
  })

  it('still checkpoints verification after a recorded edit phase', () => {
    const verification = step('command', 'verify', 'pnpm test')
    expect(shouldCreateStepCheckpoint([verification], 'edit')).toBe(true)
    expect(shouldCreateStepCheckpoint([verification], 'command')).toBe(false)
  })

  it('does not checkpoint a mixed burst based only on tool count', () => {
    const steps = Array.from({ length: 6 }, (_, index) => step(index % 2 ? 'search' : 'web', `step-${index}`))
    expect(shouldCreateStepCheckpoint(steps)).toBe(false)
    expect(shouldCreateStepCheckpoint([])).toBe(false)
  })

  it('uses the completed phase purpose in the checkpoint label', () => {
    const verification = { ...step('command', 'verify', 'pnpm test'), title: '运行测试：pnpm test' }
    expect(stepCheckpointLabel([step('edit', 'edit'), verification])).toBe('阶段完成 · 运行测试：pnpm test')
    expect(stepCheckpointLabel([])).toBe('阶段完成')
  })

  it('checkpoints long read-only investigation after useful progress without checkpointing idle thinking', () => {
    const reads = Array.from({ length: 4 }, (_, index) => ({
      ...step('read', `read-${index}`),
      startedAt: new Date(Date.UTC(2026, 11, 4, 0, 0, index * 30)).toISOString(),
      completedAt: new Date(Date.UTC(2026, 11, 4, 0, 0, (index + 1) * 30)).toISOString(),
    }))
    expect(shouldCreateStepCheckpoint(reads)).toBe(true)
    expect(shouldCreateStepCheckpoint(reads.slice(2))).toBe(false)
    expect(shouldCreateStepCheckpoint(reads.map((item) => ({ ...item, kind: 'thinking' })))).toBe(false)
  })

  it('treats a completed delegated objective as a meaningful boundary', () => {
    expect(shouldCreateStepCheckpoint([step('subagent', 'subagent')])).toBe(true)
  })
})
