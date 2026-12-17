import { describe, expect, it } from 'vitest'
import type { WorkRecord } from '../src/shared/types'
import { canContinueWork } from '../src/renderer/work-center-utils'

function work(activity: WorkRecord['activity'], status: WorkRecord['status']): WorkRecord {
  return {
    id: 'work-1', workspaceId: 'workspace-1', goal: '验证', doneWhen: [], status, activity,
    tasks: [], artifacts: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }
}

describe('Work center state', () => {
  it('does not allow continuing while the local CLI is still running', () => {
    expect(canContinueWork(work('working', 'unknown'))).toBe(false)
    expect(canContinueWork(work('working', 'blocked'))).toBe(false)
  })

  it('requires canonical reconciliation after an interrupted or uncertain attempt', () => {
    const interrupted = { ...work('idle', 'unknown'), recoveryRequired: true }
    expect(canContinueWork(interrupted)).toBe(false)
    expect(canContinueWork({ ...interrupted, status: 'ready_for_review' })).toBe(false)
    expect(canContinueWork(work('idle', 'unknown'))).toBe(false)
  })

  it('allows continuing after the process settles and synchronization succeeds', () => {
    expect(canContinueWork(work('idle', 'blocked'))).toBe(true)
    expect(canContinueWork(work('idle', 'ready_for_review'))).toBe(true)
  })
})
