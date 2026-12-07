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

  it('describes terminal commands by purpose instead of the tool kind', () => {
    const steps: RunStep[] = []
    expect(startToolStep(steps, 'bash', 'pnpm test', startedAt, 'test').title).toBe('运行测试：pnpm test')
    expect(startToolStep(steps, 'bash', 'git diff -- src/', startedAt, 'diff').title).toBe('查看代码变更')
    expect(startToolStep(steps, 'bash', './scripts/check-worktree.sh', startedAt, 'check').title).toBe('运行项目检查：check-worktree.sh')
    expect(steps.every((step) => step.title !== '终端命令')).toBe(true)
  })

  it('prefers an explicit purpose and keeps the command as detail', () => {
    const steps: RunStep[] = []
    const step = startToolStep(steps, 'bash', '运行桌面端测试', startedAt, 'test', 'pnpm test')
    expect(step.title).toBe('运行桌面端测试')
    expect(step.detail).toBe('运行桌面端测试\npnpm test')
  })

  it('preserves a description-only command purpose', () => {
    const steps: RunStep[] = []
    const step = startToolStep(steps, 'bash', 'Run local inspection', startedAt, 'inspect', '')
    expect(step.title).toBe('Run local inspection')
    expect(step.detail).toBe('Run local inspection')
  })

  it('classifies the shell previews sent by the CLI app server', () => {
    const steps: RunStep[] = []
    const bash = startToolStep(steps, 'bash', '$ pnpm test', startedAt, 'bash', '')
    expect(bash).toMatchObject({ title: '运行测试：pnpm test', detail: '$ pnpm test' })
    const powershell = startToolStep(steps, 'powershell', 'PS> git diff', startedAt, 'powershell', '')
    expect(powershell).toMatchObject({ title: '查看代码变更', detail: 'PS> git diff' })
    const custom = startToolStep(steps, 'bash', '$ custom --profile local', startedAt, 'custom-cli', '')
    expect(custom.title).toBe('执行 custom 命令')
    const assigned = startToolStep(steps, 'bash', '$ MODE=local custom', startedAt, 'assigned', '')
    expect(assigned.title).toBe('执行终端命令')
  })

  it('keeps titles concise and omits unknown command arguments', () => {
    const steps: RunStep[] = []
    const custom = startToolStep(steps, 'bash', 'custom --private-argument value', startedAt, 'custom')
    expect(custom.title).toBe('执行 custom 命令')
    expect(custom.title).not.toContain('value')
    const long = startToolStep(steps, 'bash', `检查${'详细'.repeat(60)}`, startedAt, 'long', 'custom')
    expect(long.title).toHaveLength(72)
    expect(long.title.endsWith('…')).toBe(true)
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
