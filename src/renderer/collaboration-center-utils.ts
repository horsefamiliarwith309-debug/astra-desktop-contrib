import { ui } from '@shared/ui-language'
import type { CollaborationTask, CollaborationTaskStatus } from '@shared/types'

export type CollaborationFilter = 'all' | 'queued' | 'running' | 'completed' | 'failed'

export const collaborationStatusLabels: Record<CollaborationTaskStatus, string> = {
  get queued() { return ui("排队") },
  get running() { return ui("运行中") },
  get completed() { return ui("已完成") },
  get failed() { return ui("失败") },
  get interrupted() { return ui("已停止") },
}

export const collaborationStatusColors: Record<CollaborationTaskStatus, string> = {
  queued: 'default',
  running: 'processing',
  completed: 'success',
  failed: 'error',
  interrupted: 'warning',
}

export function filterCollaborationTasks(tasks: readonly CollaborationTask[], filter: CollaborationFilter): CollaborationTask[] {
  if (filter === 'all') return [...tasks]
  if (filter === 'failed') return tasks.filter((task) => task.status === 'failed' || task.status === 'interrupted')
  return tasks.filter((task) => task.status === filter)
}

export function canCancelCollaborationTask(task: CollaborationTask): boolean {
  return task.status === 'queued' || task.status === 'running'
}

export function canRetryCollaborationTask(task: CollaborationTask): boolean {
  return !task.restartRecovery && !task.executionWorkspace?.releasedAt && (task.status === 'failed' || task.status === 'interrupted')
}

export function canContinueCollaborationTask(task: CollaborationTask): boolean {
  return task.status === 'completed'
}
