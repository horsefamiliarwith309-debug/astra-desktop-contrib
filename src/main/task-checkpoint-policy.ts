import type { RunStep } from '@shared/types'

const VERIFICATION_COMMAND = /\b(?:tests?|check|lint|typecheck|build|pytest|vitest|jest|cargo\s+(?:test|check|clippy)|go\s+test|pnpm|npm|yarn|bun)\b/i

export function shouldCreateStepCheckpoint(completedSteps: RunStep[]): boolean {
  // A completed edit followed by a verification command is a recoverable phase.
  let edited = false
  for (const step of completedSteps) {
    if (step.kind === 'edit') edited = true
    if (edited && step.kind === 'command' && VERIFICATION_COMMAND.test(`${step.title} ${step.detail}`)) return true
  }

  // A finished delegated objective is another meaningful boundary.
  if (completedSteps.some((step) => step.kind === 'subagent')) return true

  // Long mixed phases still get a recovery point even when the CLI does not emit
  // a conventional verification command. Read-only bursts stay quiet.
  const meaningful = completedSteps.filter((step) => !['thinking', 'message', 'read'].includes(step.kind))
  if (meaningful.length >= 6 && new Set(meaningful.map((step) => step.kind)).size >= 2) return true

  // Long investigations can complete a useful section without making any edits.
  const progress = completedSteps.filter((step) => step.kind !== 'thinking' && step.kind !== 'message')
  if (progress.length < 4) return false
  const started = Math.min(...progress.map((step) => Date.parse(step.startedAt)))
  const settled = Math.max(...progress.map((step) => Date.parse(step.completedAt || step.startedAt)))
  return settled - started >= 90_000
}
