import { ui } from '@shared/ui-language'
import type { WorkRecord, WorkStatus, WorkTaskStatus } from '@shared/types'

export const workStatusLabels: Record<WorkStatus, string> = {
  get preparing() { return ui("准备中") },
  get running() { return ui("运行中") },
  get waiting() { return ui("等待输入") },
  get paused() { return ui("已暂停") },
  get ready_for_review() { return ui("待审阅") },
  get completed() { return ui("已完成") },
  get failed() { return ui("失败") },
  get blocked() { return ui("阻塞") },
  get unknown() { return ui("待确认") },
}

export const workStatusColors: Record<WorkStatus, string> = {
  preparing: 'processing',
  running: 'processing',
  waiting: 'warning',
  paused: 'warning',
  ready_for_review: 'success',
  completed: 'success',
  failed: 'error',
  blocked: 'warning',
  unknown: 'default',
}

export const workTaskStatusLabels: Record<WorkTaskStatus, string> = {
  get pending() { return ui("待处理") },
  get running() { return ui("运行中") },
  get paused() { return ui("已暂停") },
  get completed() { return ui("已完成") },
  get failed() { return ui("失败") },
  get blocked() { return ui("阻塞") },
  get cancelled() { return ui("已取消") },
  get unknown() { return ui("未知") },
}

export const workTaskStatusColors: Record<WorkTaskStatus, string> = {
  pending: 'default',
  running: 'processing',
  paused: 'warning',
  completed: 'success',
  failed: 'error',
  blocked: 'warning',
  cancelled: 'default',
  unknown: 'default',
}

export function workProgress(tasks: WorkRecord['tasks']): number {
  if (tasks.length === 0) return 0
  const completed = tasks.filter((task) => task.status === 'completed').length
  return Math.round(completed / tasks.length * 100)
}

export function filterWorks(works: WorkRecord[], workspaceId: string): WorkRecord[] {
  return works
    .filter((work) => workspaceId === 'all' || work.workspaceId === workspaceId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function canContinueWork(work: WorkRecord): boolean {
  return work.activity !== 'working' && work.status !== 'running' && work.status !== 'preparing' && work.status !== 'unknown' && work.recoveryRequired !== true
}
