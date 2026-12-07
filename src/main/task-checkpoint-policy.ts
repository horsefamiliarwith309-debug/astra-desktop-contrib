import type { RunStep, RunStepKind } from '@shared/types'

const VERIFICATION_COMMAND = /\b(?:tests?|check|lint|typecheck|build|pytest|vitest|jest|cargo\s+(?:test|check|clippy)|go\s+test|pnpm|npm|yarn|bun)\b/i

export function shouldCreateStepCheckpoint(completedSteps: RunStep[], previousPhase?: RunStepKind): boolean {
  // A completed edit followed by a verification command is a recoverable phase.
  let edited = previousPhase === 'edit'
  for (const step of completedSteps) {
    if (step.kind === 'edit') edited = true
    if (edited && step.kind === 'command' && VERIFICATION_COMMAND.test(`${step.title} ${step.detail}`)) return true
  }

  // A finished delegated objective is another meaningful boundary.
  if (completedSteps.some((step) => step.kind === 'subagent')) return true

  // Moving from a multi-step investigation into implementation or execution is
  // a semantic phase boundary; a mixed burst of tool calls alone is not.
  const meaningful = completedSteps.filter((step) => !['thinking', 'message'].includes(step.kind))
  const latest = meaningful.at(-1)
  const investigationCount = meaningful.slice(0, -1).filter((step) => ['read', 'search', 'web'].includes(step.kind)).length
  if (latest && ['edit', 'command'].includes(latest.kind) && investigationCount >= 2) return true

  // Long investigations can complete a useful section without making any edits.
  const progress = completedSteps.filter((step) => step.kind !== 'thinking' && step.kind !== 'message')
  if (progress.length < 4) return false
  const started = Math.min(...progress.map((step) => Date.parse(step.startedAt)))
  const settled = Math.max(...progress.map((step) => Date.parse(step.completedAt || step.startedAt)))
  return settled - started >= 90_000
}

export function stepCheckpointLabel(completedSteps: RunStep[]): string {
  const latest = completedSteps.filter((step) => !['thinking', 'message'].includes(step.kind)).at(-1)
  if (!latest) return '阶段完成'
  return `阶段完成 · ${latest.title.trim() || '未命名步骤'}`.slice(0, 88)
}
