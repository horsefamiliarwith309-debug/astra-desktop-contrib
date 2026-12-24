import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, RunStep, ToolStatus } from '@shared/types'
import { RunSteps } from '../src/renderer/ChatContent'

const startedAt = '2026-12-24T00:00:00.000Z'
const completedAt = '2026-12-24T00:01:05.000Z'

function renderRunSteps(status: ChatMessage['status'], stepStatus: ToolStatus, streaming = false): string {
  const steps: RunStep[] = [{
    id: 'step-1',
    kind: 'thinking',
    title: '思考',
    status: stepStatus,
    startedAt,
    completedAt: streaming ? undefined : completedAt,
    durationMs: streaming ? undefined : 65_000,
  }]
  return renderToStaticMarkup(createElement(RunSteps, {
    steps,
    streaming,
    status,
    conversationId: 'conversation-1',
    onOpenLink: vi.fn(),
  }))
}

describe('RunSteps duration', () => {
  afterEach(() => vi.useRealTimers())

  it('keeps showing the elapsed time while running', () => {
    vi.useFakeTimers()
    vi.setSystemTime(completedAt)

    expect(renderRunSteps('streaming', 'running', true)).toContain('正在执行 · 1 分 5 秒')
  })

  it.each([
    ['completed', 'completed', '执行完成 · 1 分 5 秒'],
    ['failed', 'failed', '任务失败 · 1 分 5 秒'],
    ['interrupted', 'failed', '任务已停止 · 1 分 5 秒'],
  ] as const)('shows the final duration for %s', (status, stepStatus, expected) => {
    expect(renderRunSteps(status, stepStatus)).toContain(expected)
  })

  it('keeps the final duration when only some steps failed', () => {
    expect(renderRunSteps('completed', 'failed')).toContain('执行结束 · 1 个步骤失败 · 1 分 5 秒')
  })
})
