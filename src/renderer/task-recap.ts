import type { ChatMessage, FileAttachment, RunStep, WorkspaceChangeSet } from '@shared/types'

export type TaskRecap = {
  status: 'completed' | 'failed' | 'interrupted'
  sourceId: string
  changes?: WorkspaceChangeSet
  checks: RunStep[]
  artifacts: Array<{ messageId: string; file: FileAttachment }>
}

// Only recognize commands with verification semantics. Shell calls for opening
// files or gathering information are not successful validations.
const verification = /(?:^|[\s/])(?:check-worktree\.sh|(?:pnpm|npm|yarn|bun)\s+(?:run\s+)?(?:test|typecheck|lint|build|check)(?=[\s:]|$)|(?:cargo|go)\s+(?:test|check|build)\b|(?:vitest|jest|pytest|eslint|tsc)\b)/i

export function buildTaskRecaps(messages: ChatMessage[]): Map<string, TaskRecap> {
  const recaps = new Map<string, TaskRecap>()
  let started = false
  let source: ChatMessage | undefined
  let outcome: ChatMessage | undefined
  let artifacts: TaskRecap['artifacts'] = []

  function finish() {
    if (!started || !outcome || !source) return
    const status = outcome.status
    if (status !== 'completed' && status !== 'failed' && status !== 'interrupted') return
    if (!source.steps?.length && !source.changes && !artifacts.length && status === 'completed') return
    recaps.set(outcome.id, {
      status, sourceId: source.id, changes: source.changes,
      checks: (source.steps ?? []).filter((step) => step.kind === 'command' && step.status !== 'running'
        && verification.test(step.detail ?? '')),
      artifacts,
    })
  }

  for (const message of messages) {
    if (message.role === 'user' && message.status !== 'queued' && (!message.guidance || (message.status === 'completed' && message.queuedFollowUpToTurnId === message.guidance.turnId && message.guidance.status === 'returned'))) {
      finish()
      started = true
      source = undefined
      outcome = undefined
      artifacts = []
    } else if (started && message.role === 'assistant') {
      for (const file of message.attachments ?? []) artifacts.push({ messageId: message.id, file })
      if (message.attachments?.length && !message.steps?.length && !message.changes
        && /^已发布(?:图片|文件)附件[：:]/u.test(message.text)) continue
      source = message
      outcome = message
    } else if (started && message.role === 'system' && (message.status === 'failed' || message.status === 'interrupted')) {
      outcome = message
      source ??= message
    }
  }
  finish()
  return recaps
}
