import type { ChatMessage, RunStep, RunStepKind, ToolStatus } from '@shared/types'

const MAX_DETAIL_CHARS = 2000
const MAX_STEP_TITLE_CHARS = 72
const anonymousCompletions = new WeakMap<ChatMessage, Map<string, number>>()

function compactStepTitle(value: string): string {
  const compact = value.trim().replace(/\s+/g, ' ')
  if (compact.length <= MAX_STEP_TITLE_CHARS) return compact
  return `${compact.slice(0, MAX_STEP_TITLE_CHARS - 1)}…`
}

export function commandStepTitle(command: string, purpose = ''): string {
  const normalizedCommand = command.trim().replace(/\s+/g, ' ')
  const explicitPurpose = purpose.trim().replace(/\s+/g, ' ')
  if (explicitPurpose && explicitPurpose !== normalizedCommand) return compactStepTitle(explicitPurpose)
  if (!normalizedCommand) return '执行终端命令'

  if (/\bscripts\/check-worktree\.sh\b/.test(normalizedCommand)) return '运行项目检查：check-worktree.sh'
  if (/\b(?:pnpm|npm|yarn|bun)\s+(?:run\s+)?typecheck\b|\btsc\b|\bcargo\s+check\b/i.test(normalizedCommand)) return '检查代码类型'
  if (/\b(?:lint|clippy|eslint)\b/i.test(normalizedCommand)) return '检查代码规范'
  if (/\b(?:pnpm|npm|yarn|bun)\s+(?:run\s+)?test\b|\b(?:vitest|jest|pytest)\b|\bcargo\s+test\b|\bgo\s+test\b/i.test(normalizedCommand)) {
    const packageTest = /(?:^|\s)((?:pnpm|npm|yarn|bun)\s+(?:run\s+)?test)(?:\s|$)/i.exec(normalizedCommand)?.[1]
    return `运行测试${packageTest ? `：${packageTest}` : ''}`
  }
  if (/\b(?:pnpm|npm|yarn|bun)\s+(?:run\s+)?(?:build|dist|pack)\b|\b(?:cargo|go)\s+build\b|\bmake\b/i.test(normalizedCommand)) return '构建项目'
  if (/\b(?:pnpm|npm|yarn|bun)\s+(?:install|ci)\b/i.test(normalizedCommand)) return '安装项目依赖'
  if (/(?:^|\s)git\s+status\b/.test(normalizedCommand)) return '检查 Git 工作区状态'
  if (/(?:^|\s)git\s+diff\b/.test(normalizedCommand)) return '查看代码变更'
  if (/(?:^|\s)git\s+log\b/.test(normalizedCommand)) return '查看提交记录'
  if (/(?:^|\s)git\s+commit\b/.test(normalizedCommand)) return '提交代码修改'
  if (/(?:^|\s)git\s+push\b/.test(normalizedCommand)) return '推送代码到远程'
  if (/(?:^|\s)git\s+(?:fetch|pull)\b/.test(normalizedCommand)) return '获取远程更新'
  if (/(?:^|\s)gh\s+issue\s+create\b/.test(normalizedCommand)) return '创建 GitHub Issue'
  if (/(?:^|\s)gh\s+pr\s+create\b/.test(normalizedCommand)) return '创建 GitHub PR'
  if (/(?:^|\s)(?:rg|grep|find)\b/.test(normalizedCommand)) return '搜索项目内容'
  if (/(?:^|\s)(?:cat|sed|head|tail)\b/.test(normalizedCommand)) return '查看文件内容'
  if (/(?:^|\s)(?:ls|pwd)\b/.test(normalizedCommand)) return '查看工作区目录'
  if (/(?:^|\s)node\b/.test(normalizedCommand)) return '运行 Node.js 脚本'
  if (/(?:^|\s)python(?:3)?\b/.test(normalizedCommand)) return '运行 Python 脚本'
  if (/(?:^|\s)swift\b/.test(normalizedCommand)) return '运行 Swift 代码'

  const firstWord = normalizedCommand.split(' ', 1)[0]
  const executable = /^[\w./\\:-]+$/.test(firstWord) ? firstWord.split(/[\\/]/).pop() : undefined
  return executable ? compactStepTitle(`执行 ${executable} 命令`) : '执行终端命令'
}

export function stepDefinitionForTool(name: string): { kind: RunStepKind; title: string } {
  const normalized = name.toLowerCase()
  if (normalized === 'agent' || normalized.includes('spawn_agent')) {
    return { kind: 'subagent', title: '子智能体' }
  }
  if (normalized.includes('read') || normalized.includes('list_dir') || normalized.includes('glob')) {
    return { kind: 'read', title: '读取文件' }
  }
  if (normalized.includes('search') || normalized.includes('grep') || normalized.includes('find')) {
    return { kind: 'search', title: '搜索内容' }
  }
  if (normalized.includes('bash') || normalized.includes('shell') || normalized.includes('exec') || normalized.includes('run_script')) {
    return { kind: 'command', title: '终端命令' }
  }
  if (normalized.includes('write') || normalized.includes('edit') || normalized.includes('replace') || normalized.includes('patch')) {
    return { kind: 'edit', title: '修改文件' }
  }
  if (normalized.includes('web') || normalized.includes('browser')) {
    return { kind: 'web', title: '网页操作' }
  }
  if (normalized.includes('desktop') || normalized.includes('gui')) {
    return { kind: 'tool', title: '桌面自动化' }
  }
  return { kind: 'tool', title: name || '工具调用' }
}

export function startToolStep(
  steps: RunStep[],
  name: string,
  description: string,
  now: string,
  id: string,
  command?: string,
): RunStep {
  closePresentationSteps(steps, now)
  const definition = stepDefinitionForTool(name)
  // The CLI app server sends shell previews as descriptions, without a command field.
  const previewCommand = definition.kind === 'command'
    ? /^(?:\$|PS>)\s+(.+)$/is.exec(description.trim())?.[1]
    : undefined
  const commandText = command?.trim() || previewCommand || (command === undefined ? description : '')
  const purpose = previewCommand || command === undefined ? '' : description
  const detail = command && description.trim() && (previewCommand ?? description.trim()) !== command.trim()
    ? `${description.trim()}\n${command}`
    : description || command || ''
  const step: RunStep = {
    id,
    kind: definition.kind,
    title: definition.kind === 'command' ? commandStepTitle(commandText, purpose) : definition.title,
    detail: detail.slice(0, MAX_DETAIL_CHARS),
    status: 'running',
    startedAt: now,
    toolName: name,
  }
  steps.push(step)
  return step
}

function closePresentationSteps(steps: RunStep[], now: string): void {
  for (const step of steps) {
    if (step.status === 'running' && (step.kind === 'thinking' || step.kind === 'message')) {
      finishStep(step, 'completed', now)
    }
  }
}

export function completeToolCall(
  message: ChatMessage,
  name: string,
  durationMs: number | undefined,
  now: string,
): RunStep[] {
  const tools = message.tools.filter((tool) => tool.name === name && tool.status === 'running')
  if (tools.length === 0) return []
  const completions = anonymousCompletions.get(message) ?? new Map<string, number>()
  const received = (completions.get(name) ?? 0) + 1
  // The CLI omits call IDs. Wait for the full same-name group before updating individual rows.
  if (received < tools.length) {
    completions.set(name, received)
    anonymousCompletions.set(message, completions)
    return []
  }
  completions.delete(name)
  const measuredDuration = tools.length === 1 ? durationMs : undefined
  const completedSteps: RunStep[] = []
  for (const tool of tools) {
    tool.status = 'completed'
    tool.durationMs = measuredDuration
    const step = message.steps?.find((item) => item.id === tool.id)
    if (step && step.kind !== 'subagent' && step.status === 'running') {
      finishStep(step, 'completed', now, measuredDuration)
      completedSteps.push(step)
    }
  }
  return completedSteps
}

export function startThinkingStep(steps: RunStep[], now: string, id: string): RunStep {
  const running = steps.find((step) => step.kind === 'thinking' && step.status === 'running')
  if (running) return running
  const step: RunStep = { id, kind: 'thinking', title: '思考', status: 'running', startedAt: now }
  steps.push(step)
  return step
}

export function appendThinkingDetail(step: RunStep, delta: string): string {
  const detail = step.detail ?? ''
  if (detail.length >= MAX_DETAIL_CHARS) return ''
  const appended = delta.slice(0, MAX_DETAIL_CHARS - detail.length)
  step.detail = detail + appended
  return appended
}

export function completeThinkingStep(steps: RunStep[], now: string): boolean {
  const step = [...steps].reverse().find((item) => item.kind === 'thinking' && item.status === 'running')
  if (!step) return false
  finishStep(step, 'completed', now)
  return true
}

export function startMessageStep(steps: RunStep[], now: string, id: string): void {
  closePresentationSteps(steps, now)
  if (!steps.some((item) => item.kind === 'message' && item.status === 'running')) {
    steps.push({ id, kind: 'message', title: '生成回答', status: 'running', startedAt: now })
  }
}

export function completeMessageStep(steps: RunStep[], now: string): void {
  const step = [...steps].reverse().find((item) => item.kind === 'message' && item.status === 'running')
  if (step) finishStep(step, 'completed', now)
}

export function completeRunningSteps(steps: RunStep[], status: ToolStatus, now: string): void {
  for (const step of steps) {
    if (step.status === 'running') finishStep(step, status, now)
  }
}

function finishStep(step: RunStep, status: ToolStatus, now: string, durationMs?: number): void {
  step.status = status
  step.completedAt = now
  step.durationMs = step.toolName ? durationMs : durationMs ?? Math.max(0, new Date(now).getTime() - new Date(step.startedAt).getTime())
}
