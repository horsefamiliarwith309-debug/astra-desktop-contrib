import type { RunStep } from '@shared/types'

const toolKinds = new Set<RunStep['kind']>(['read', 'search', 'command', 'edit', 'web', 'tool'])

export type RunStepEntry =
  | { type: 'step'; step: RunStep }
  | { type: 'group'; id: string; steps: RunStep[] }

export function groupConsecutiveToolSteps(steps: RunStep[], limit = steps.length): RunStepEntry[] {
  const firstVisibleIndex = Math.max(0, steps.length - limit)
  const entries: RunStepEntry[] = []
  let buffer: RunStep[] = []
  let groupStart: RunStep | undefined
  const flush = () => {
    if (groupStart && buffer.length >= 2) entries.push({ type: 'group', id: groupStart.id, steps: buffer })
    else for (const step of buffer) entries.push({ type: 'step', step })
    buffer = []
    groupStart = undefined
  }
  for (const [index, step] of steps.entries()) {
    if (toolKinds.has(step.kind)) {
      groupStart ??= step
      if (index >= firstVisibleIndex) buffer.push(step)
      continue
    }
    flush()
    if (index >= firstVisibleIndex) entries.push({ type: 'step', step })
  }
  flush()
  return entries
}
