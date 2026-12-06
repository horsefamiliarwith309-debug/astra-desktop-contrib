import { describe, expect, it } from 'vitest'
import type { ChatMessage, RunStep } from '@shared/types'
import { appendThinkingDetail, completeMessageStep, completeRunningSteps, completeThinkingStep, completeToolCall, startMessageStep, startToolStep, startThinkingStep, stepDefinitionForTool } from '../src/main/run-steps'

const startedAt = '2026-11-27T00:00:00.000Z'
const completedAt = '2026-11-27T00:00:01.500Z'

describe('run steps', () => {
  it('classifies real Astra tool names into readable step kinds', () => {
    expect(stepDefinitionForTool('read_file')).toEqual({ kind: 'read', title: '读取文件' })
    expect(stepDefinitionForTool('grep')).toEqual({ kind: 'search', title: '搜索内容' })
    expect(stepDefinitionForTool('bash')).toEqual({ kind: 'command', title: '终端命令' })
    expect(stepDefinitionForTool('str_replace')).toEqual({ kind: 'edit', title: '修改文件' })
    expect(stepDefinitionForTool('web_fetch')).toEqual({ kind: 'web', title: '网页操作' })
    expect(stepDefinitionForTool('astra-desktop-automate desktop_click')).toEqual({ kind: 'tool', title: '桌面自动化' })
    expect(stepDefinitionForTool('agent')).toEqual({ kind: 'subagent', title: '子智能体' })
  })

  it('closes the previous running step when a tool starts', () => {
    const steps: RunStep[] = []
    startThinkingStep(steps, startedAt, 'thinking')
    startToolStep(steps, 'read_file', 'Reading: App.tsx', completedAt, 'read')
    expect(steps.map((step) => step.status)).toEqual(['completed', 'running'])
    expect(steps[1].detail).toBe('Reading: App.tsx')
    expect(steps[0].detail).toBeUndefined()
  })

  it('keeps a subagent step running while the parent waits or uses other tools', () => {
    const steps: RunStep[] = []
    startToolStep(steps, 'agent', 'Spawn agent: Research', startedAt, 'agent-1')
    startToolStep(steps, 'agent', 'Agent: wait', completedAt, 'agent-2')
    expect(steps[0].status).toBe('running')
    expect(steps[1].status).toBe('running')
    completeRunningSteps(steps, 'completed', completedAt)
    expect(steps.every((step) => step.status === 'completed')).toBe(true)
  })

  it('keeps tools running across other starts and only records identifiable durations', () => {
    const steps: RunStep[] = []
    const message: ChatMessage = { id: 'answer', role: 'assistant', text: '', createdAt: startedAt, tools: [], steps }
    const start = (name: string, id: string) => {
      message.tools.push({ id, name, description: id, status: 'running' })
      startToolStep(steps, name, id, startedAt, id)
    }
    start('read_file', 'a')
    start('bash', 'b')
    start('read_file', 'c')
    startMessageStep(steps, completedAt, 'answer')
    expect(steps.map((step) => step.status)).toEqual(['running', 'running', 'running', 'running'])
    completeToolCall(message, 'read_file', 25, completedAt)
    expect(message.tools.map((tool) => tool.status)).toEqual(['running', 'running', 'running'])
    completeToolCall(message, 'bash', 50, completedAt)
    expect(steps[1]).toMatchObject({ status: 'completed', durationMs: 50 })
    completeToolCall(message, 'read_file', 100, completedAt)
    expect(steps.map((step) => step.status)).toEqual(['completed', 'completed', 'completed', 'running'])
    expect(steps[0].durationMs).toBeUndefined()
    expect(steps[2].durationMs).toBeUndefined()
  })

  it('records thinking lifecycle and duration without a text detail', () => {
    const steps: RunStep[] = []
    const step = startThinkingStep(steps, startedAt, 'thinking')
    expect(startThinkingStep(steps, startedAt, 'duplicate')).toBe(step)
    expect(completeThinkingStep(steps, completedAt)).toBe(true)
    expect(completeThinkingStep(steps, completedAt)).toBe(false)
    expect(steps).toEqual([{
      id: 'thinking', kind: 'thinking', title: '思考', startedAt,
      completedAt, status: 'completed', durationMs: 1500,
    }])
  })

  it('preserves whitespace across streamed thinking chunks and respects the detail limit', () => {
    const steps: RunStep[] = []
    const step = startThinkingStep(steps, startedAt, 'thinking')
    expect(appendThinkingDetail(step, 'Check the output. ')).toBe('Check the output. ')
    expect(appendThinkingDetail(step, '\nThen verify the result.')).toBe('\nThen verify the result.')
    expect(step.detail).toBe('Check the output. \nThen verify the result.')
    const remaining = 2000 - (step.detail?.length ?? 0)
    expect(appendThinkingDetail(step, 'x'.repeat(2000))).toHaveLength(remaining)
    expect(step.detail).toHaveLength(2000)
    expect(appendThinkingDetail(step, 'extra')).toBe('')
  })

  it('marks message and remaining steps complete', () => {
    const steps: RunStep[] = []
    startThinkingStep(steps, startedAt, 'thinking')
    startMessageStep(steps, completedAt, 'message')
    expect(steps.map((step) => step.status)).toEqual(['completed', 'running'])
    completeMessageStep(steps, completedAt)
    expect(steps.every((step) => step.status === 'completed')).toBe(true)
    completeRunningSteps(steps, 'failed', completedAt)
    expect(steps.every((step) => step.status === 'completed')).toBe(true)
  })
})
