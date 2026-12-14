import { getUiLanguage, ui } from '@shared/ui-language'
import { useMemo, useState } from 'react'
import { App as AntApp, Alert, Button, Drawer, Empty, Popconfirm, Tabs, Tag, Tooltip } from 'antd'
import { ArrowLeftOutlined, MessageOutlined, PlayCircleOutlined, ReadOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons'
import { TaskDeliveryPanel } from './TaskDeliveryPanel'
import { DelegatedAgentEditor } from './DelegatedAgentEditor'
import type { CollaborationRecoveryAction, CollaborationRecoveryInspection, CollaborationTask, DesktopSnapshot } from '@shared/types'
import {
  canCancelCollaborationTask,
  canContinueCollaborationTask,
  canRetryCollaborationTask,
  collaborationStatusColors,
  collaborationStatusLabels,
  filterCollaborationTasks,
  type CollaborationFilter,
} from './collaboration-center-utils'

export function CollaborationCenter({
  snapshot,
  onBack,
  onOpenConversation,
  onRefresh,
}: {
  snapshot: DesktopSnapshot
  onBack: () => void
  onOpenConversation: (id: string) => void
  onRefresh: () => Promise<unknown>
}) {
  const { message } = AntApp.useApp()
  const [filter, setFilter] = useState<CollaborationFilter>('all')
  const [agentEditorOpen, setAgentEditorOpen] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [busyId, setBusyId] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [recovery, setRecovery] = useState<{ id: string; details: CollaborationRecoveryInspection }>()
  const [recoveryBusy, setRecoveryBusy] = useState(false)
  const tasks = useMemo(() => [...(snapshot.collaborationTasks || [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [snapshot.collaborationTasks])
  const visibleTasks = useMemo(() => filterCollaborationTasks(tasks, filter), [filter, tasks])
  const selected = selectedId ? tasks.find((task) => task.id === selectedId) || null : null
  const canReleaseWorktree = selected?.executionWorkspace?.mode === 'worktree' && !selected.executionWorkspace.releasedAt
    && !snapshot.runningConversationIds.includes(selected.targetConversationId)
    && !tasks.some((task) => task.targetConversationId === selected.targetConversationId && canCancelCollaborationTask(task))
  const count = (status: CollaborationTask['status']) => tasks.filter((task) => task.status === status).length
  const failedCount = count('failed') + count('interrupted')
  const titleFor = (id: string) => snapshot.conversations.find((conversation) => conversation.id === id)?.title || ui("已删除对话")

  const checkRecovery = async (id: string, action?: CollaborationRecoveryAction) => {
    if (recoveryBusy) return
    setRecoveryBusy(true)
    setError('')
    try {
      if (action) {
        await window.astraDesktop.resolveCollaborationRecovery(id, action)
        await onRefresh()
      }
      const details = await window.astraDesktop.inspectCollaborationRecovery(id)
      setRecovery({ id, details })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setRecoveryBusy(false)
    }
  }

  const refresh = async () => {
    setRefreshing(true)
    setError('')
    try {
      await onRefresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setRefreshing(false)
    }
  }

  const run = async (task: CollaborationTask, action: 'cancel' | 'retry' | 'continue' | 'release') => {
    if (busyId) return
    setBusyId(task.id)
    setError('')
    try {
      if (action === 'cancel') {
        await window.astraDesktop.cancelCollaborationTask(task.id)
        message.success(ui("已请求取消协作任务"))
      } else if (action === 'retry') {
        await window.astraDesktop.retryCollaborationTask(task.id)
        message.success(ui("已重新派发任务"))
      } else if (action === 'release') {
        await window.astraDesktop.releaseCollaborationWorkspace(task.id)
        message.success(ui("已释放协作 worktree"))
      } else {
        await window.astraDesktop.continueCollaborationTask(task.id)
        setSelectedId('')
        onOpenConversation(task.originConversationId)
        return
      }
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="collaboration-view">
      <header className="main-header import-header">
        <div className="header-title">
          <Button type="text" icon={<ArrowLeftOutlined />} aria-label={ui("返回聊天")} onClick={onBack} />
          <div><h1>{ui("协作中心")}</h1><div className="header-subtitle">{ui("来源 · 目标 · 队列 · 结果")}</div></div>
        </div>
        <div className="header-actions">
          <Button onClick={() => setAgentEditorOpen(true)}>{ui("自定义 Agent")}</Button>
          <Button icon={<ReloadOutlined />} loading={refreshing} onClick={() => void refresh()}>{ui("刷新")}</Button>
        </div>
      </header>
      <div className="collaboration-scroll">
        <div className="collaboration-content">
          <section className="collaboration-summary" aria-label={ui("协作概览")}>
            <div><span>{ui("排队")}</span><strong>{count('queued')}</strong></div>
            <div><span>{ui("运行中")}</span><strong>{count('running')}</strong></div>
            <div><span>{ui("已完成")}</span><strong>{count('completed')}</strong></div>
            <div><span>{ui("失败与停止")}</span><strong>{failedCount}</strong></div>
          </section>
          {!selected && error && <Alert className="collaboration-alert" type="error" showIcon title={ui("协作操作失败")} description={error} />}
          <Tabs
            activeKey={filter}
            onChange={(key) => setFilter(key as CollaborationFilter)}
            items={[
              { key: 'all', label: ui`全部 ${tasks.length}` },
              { key: 'queued', label: ui`排队 ${count('queued')}` },
              { key: 'running', label: ui`运行中 ${count('running')}` },
              { key: 'completed', label: ui`已完成 ${count('completed')}` },
              { key: 'failed', label: ui`失败与停止 ${failedCount}` },
            ]}
          />
          {visibleTasks.length === 0 ? (
            <Empty className="collaboration-empty" image={Empty.PRESENTED_IMAGE_SIMPLE} description={tasks.length === 0 ? ui("还没有协作任务") : ui("当前筛选下没有任务")} />
          ) : (
            <div className="collaboration-task-list" aria-label={ui("协作任务列表")}>
              {visibleTasks.map((task) => (
                <section className="collaboration-task-row" key={task.id} data-task-id={task.id}>
                  <div className="collaboration-task-route">
                    <Button type="text" size="small" icon={<MessageOutlined />} onClick={() => onOpenConversation(task.originConversationId)} title={titleFor(task.originConversationId)}>
                      {titleFor(task.originConversationId)}
                    </Button>
                    <span>→</span>
                    <Button type="text" size="small" onClick={() => onOpenConversation(task.targetConversationId)} title={titleFor(task.targetConversationId)}>
                      {titleFor(task.targetConversationId)}
                    </Button>
                  </div>
                  <div className="collaboration-task-status">
                    <Tag color={collaborationStatusColors[task.status]}>{collaborationStatusLabels[task.status]}</Tag>
                    <time>{new Date(task.updatedAt).toLocaleString(getUiLanguage())}</time>
                  </div>
                  <Tooltip title={task.instruction}><div className="collaboration-task-instruction">{task.instruction}</div></Tooltip>
                  <div className="collaboration-task-actions">
                    <Button type="text" size="small" icon={<ReadOutlined />} aria-label={ui`查看结果 ${task.id}`} onClick={() => setSelectedId(task.id)}>{task.restartRecovery ? ui("恢复详情") : ui("结果")}</Button>
                    {canCancelCollaborationTask(task) && (
                      <Button type="text" size="small" danger icon={<StopOutlined />} loading={busyId === task.id} aria-label={ui`取消任务 ${task.id}`} onClick={() => void run(task, 'cancel')}>{ui("取消")}</Button>
                    )}
                    {canRetryCollaborationTask(task) && (
                      <Button type="text" size="small" icon={<ReloadOutlined />} loading={busyId === task.id} aria-label={ui`重试任务 ${task.id}`} onClick={() => void run(task, 'retry')}>{ui("重试")}</Button>
                    )}
                    {canContinueCollaborationTask(task) && (
                      <Button type="text" size="small" icon={<PlayCircleOutlined />} loading={busyId === task.id} aria-label={ui`让来源继续 ${task.id}`} onClick={() => void run(task, 'continue')}>{ui("让 A 继续")}</Button>
                    )}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>

      {agentEditorOpen && <DelegatedAgentEditor key={snapshot.authRevision + ":" + snapshot.settings.activeWorkspaceId} workspaceId={snapshot.settings.activeWorkspaceId} onClose={() => setAgentEditorOpen(false)} />}
      <Drawer title={ui("协作结果")} open={Boolean(selected)} onClose={() => setSelectedId('')} size={520} className="collaboration-result-drawer">
        {selected && (
          <div className="collaboration-result-content">
            <div className="collaboration-result-status">
              <Tag color={collaborationStatusColors[selected.status]}>{collaborationStatusLabels[selected.status]}</Tag>
              <span>{selected.id}</span>
            </div>
            <div className="collaboration-result-route">
              <Button type="text" size="small" onClick={() => { setSelectedId(''); onOpenConversation(selected.originConversationId) }}>{ui("来源：")}{titleFor(selected.originConversationId)}</Button>
              <Button type="text" size="small" onClick={() => { setSelectedId(''); onOpenConversation(selected.targetConversationId) }}>{ui("目标：")}{titleFor(selected.targetConversationId)}</Button>
            </div>
            {selected.executionWorkspace && (
              <section>
                <h3>{ui("本地执行范围")}</h3>
                <div className="collaboration-result-text">
                  {selected.executionWorkspace.releasedAt ? ui("worktree 已释放") : selected.executionWorkspace.mode === 'read-only'
                    ? ui("只读 · 共享工作目录") : ui("可写 · 独立 Git worktree")}
                  <br />{selected.executionWorkspace.path}
                  {selected.executionWorkspace.branch && <><br />{selected.executionWorkspace.branch}</>}
                  {selected.agent && <><br />{selected.agent.name} · {selected.agent.scope === 'project' ? ui("项目级") : ui("用户级")}</>}
                </div>
                {canReleaseWorktree && (
                  <Popconfirm
                    title={ui("释放此协作 worktree？")}
                    description={ui("仅移除干净的任务工作目录。历史记录和带有任务提交的分支会保留。")}
                    okText={ui("释放 worktree")}
                    onConfirm={() => run(selected, 'release')}
                  >
                    <Button loading={busyId === selected.id}>{ui("释放 worktree")}</Button>
                  </Popconfirm>
                )}
              </section>
            )}
            {selected.status === 'completed' && (selected.executionWorkspace?.mode === 'worktree'
              ? <TaskDeliveryPanel key={selected.id} taskId={selected.id} />
              : <p>{ui("只有可写 Git 子任务可以交付提交。")}</p>)}
            <section>
              <h3>{ui("原始指令")}</h3>
              <div className="collaboration-result-text">{selected.instruction}</div>
            </section>
            <section>
              <h3>{selected.error ? ui("失败原因") : ui("执行结果")}</h3>
              {selected.result || selected.error
                ? <div className="collaboration-result-text">{selected.error || selected.result}</div>
                : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("结果尚未生成")} />}
            </section>
            {selected.restartRecovery && (
              <section>
                <h3>{ui("重启中断恢复")}</h3>
                <Button loading={recoveryBusy} onClick={() => void checkRecovery(selected.id)}>{ui("检查原任务")}</Button>
                {recovery?.id === selected.id && (
                  <>
                    <p role="status">{ui(recovery.details.detail)}</p>
                    {recovery.details.turnId && <p>{ui`最后接收的任务回执 ${recovery.details.turnId}`}</p>}
                    {recovery.details.lastTool && <p>{ui`最后记录的工具 ${recovery.details.lastTool.name}`}</p>}
                    {recovery.details.workspace && <p className="collaboration-result-text">{recovery.details.workspace} {recovery.details.head?.slice(0, 12)}</p>}
                    {recovery.details.result && <div className="collaboration-result-text">{recovery.details.result}</div>}
                    {recovery.details.actions.map((action) => {
                      const label = {
                        continue: ui("在原会话继续剩余工作"),
                        redispatch: ui("新建尝试"),
                        dismiss: ui("放弃恢复"),
                        'recover-result': ui("取回已完成结果"),
                      }[action]
                      return (
                        <Popconfirm key={action} title={label}
                          description={action === 'redispatch' ? ui("新尝试从来源工作区开始。请先检查原任务已产生的改动和外部操作。") : undefined}
                          onConfirm={() => checkRecovery(selected.id, action)}>
                          <Button disabled={recoveryBusy} type="text">{label}</Button>
                        </Popconfirm>
                      )
                    })}
                  </>
                )}
              </section>
            )}
            {canRetryCollaborationTask(selected) && <Button icon={<ReloadOutlined />} loading={busyId === selected.id} onClick={() => void run(selected, 'retry')}>{ui("重试任务")}</Button>}
            {canContinueCollaborationTask(selected) && <Button type="primary" icon={<PlayCircleOutlined />} loading={busyId === selected.id} onClick={() => void run(selected, 'continue')}>{ui("让 A 读取结果并继续")}</Button>}
            {error && <Alert type="error" showIcon title={ui("协作操作失败")} description={error} />}
          </div>
        )}
      </Drawer>
    </div>
  )
}
