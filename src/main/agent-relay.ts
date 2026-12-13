import type { AgentRelay, CollaborationTask, DelegatedTaskWorkspace } from '@shared/types'
import { captureWorkspaceTree, disposeWorkspaceTree } from './change-set'

export function relayVerdict(text: string | undefined): { verdict: 'pass' | 'fail'; evidence: string } | undefined {
  if (!text) return
  const [header, ...body] = text.trim().split(/\r?\n/)
  const match = /^VERDICT:\s*(PASS|FAIL)$/i.exec(header)
  const evidence = body.join('\n').trim()
  if (match && evidence) return { verdict: match[1].toLowerCase() as 'pass' | 'fail', evidence }
}

export async function captureRelayTree(workspace: DelegatedTaskWorkspace | undefined) {
  if (workspace?.mode !== 'worktree' || !workspace.checkout || workspace.releasedAt) throw new Error('实现任务的隔离工作区不可用。')
  const snapshot = await captureWorkspaceTree(workspace.path)
  if (!snapshot) throw new Error('无法确认实现工作区的版本。')
  try {
    return snapshot.worktreeTree
  } finally {
    await disposeWorkspaceTree(snapshot)
  }
}

export function relayInstruction(relay: AgentRelay, stage: 'implement' | 'review' | 'repair', previous?: CollaborationTask): string {
  const context = ['Task objective:', relay.goal, 'Acceptance criteria:', relay.acceptance]
  if (stage === 'implement') return [
    ...context, 'Implement the task in this isolated worktree. Leave the deliverable in this worktree and finish with a summary of changes and evidence. Keep the main workspace untouched.',
  ].join('\n')
  if (stage === 'review') return [
    ...context, 'Independently verify the implementation in this read-only worktree (recorded Git tree: ' + relay.reviewCommit + ').',
    'Use the specified criteria and inspect the actual changed files and available evidence. Do not modify the source or rely on the implementer’s conclusion.',
    'Return VERDICT: PASS or VERDICT: FAIL alone on the first line, followed by verified checks and evidence or actionable reproduction steps. A check you cannot verify is a failure to confirm.',
    'Implementer evidence:', (previous?.result ?? '').slice(0, 1600),
  ].join('\n')
  return [
    ...context, 'Fix the issues reported by independent review in this same implementation worktree. Keep the fix in this worktree.',
    'Review evidence and reproduction:', (previous?.result || previous?.error || '').slice(0, 2500),
  ].join('\n')
}
