import { getUiLanguage, productText, ui } from '@shared/ui-language'
import { useId, useState } from 'react'
import { Button, Tag, Timeline, Tooltip } from 'antd'
import {
  BranchesOutlined,
  CheckCircleFilled,
  ClockCircleFilled,
  CloseCircleFilled,
  DownOutlined,
  HistoryOutlined,
  LoadingOutlined,
  PlayCircleOutlined,
  RightOutlined,
  StopOutlined,
} from '@ant-design/icons'
import type { RunStep, TaskCheckpoint } from '@shared/types'

const kindLabels: Record<TaskCheckpoint['kind'], string> = {
  get turn_started() { return ui("任务开始") },
  get step_completed() { return ui("步骤完成") },
  get turn_completed() { return ui("任务完成") },
  get turn_failed() { return ui("任务失败") },
  get turn_interrupted() { return ui("任务中断") },
  get manual() { return ui("手动保存") },
}

const statusLabels: Record<TaskCheckpoint['status'], string> = {
  get running() { return ui("进行中") },
  get completed() { return ui("已完成") },
  get failed() { return ui("失败") },
  get interrupted() { return ui("已中断") },
}

const statusColors: Record<TaskCheckpoint['status'], string> = {
  running: 'blue',
  completed: 'green',
  failed: 'red',
  interrupted: 'orange',
}

function StatusIcon({ status }: { status: TaskCheckpoint['status'] }) {
  if (status === 'running') return <LoadingOutlined spin />
  if (status === 'completed') return <CheckCircleFilled />
  if (status === 'failed') return <CloseCircleFilled />
  if (status === 'interrupted') return <StopOutlined />
  return <ClockCircleFilled />
}

function formatCheckpointTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(getUiLanguage(), { dateStyle: 'short', timeStyle: 'short' })
}

export function TaskCheckpointCard({
  checkpoints,
  steps,
  running,
  busy,
  onResume,
  onBranch,
}: {
  checkpoints: TaskCheckpoint[]
  steps?: RunStep[]
  running: boolean
  busy: boolean
  onResume: (checkpoint: TaskCheckpoint) => void
  onBranch: (checkpoint: TaskCheckpoint) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const timelineId = useId()
  const progressId = useId()
  const items = expanded ? checkpoints.map((checkpoint) => ({
    key: checkpoint.id,
    color: statusColors[checkpoint.status],
    dot: <StatusIcon status={checkpoint.status} />,
    content: (
      <div className="task-checkpoint-item" data-checkpoint-id={checkpoint.id}>
        <div className="task-checkpoint-copy">
          <div className="task-checkpoint-heading">
            <strong title={checkpoint.kind === 'manual' ? checkpoint.label : productText(checkpoint.label)}>{checkpoint.kind === 'manual' ? checkpoint.label : productText(checkpoint.label)}</strong>
            <Tag color={statusColors[checkpoint.status]} variant="outlined" icon={<StatusIcon status={checkpoint.status} />}>
              {statusLabels[checkpoint.status]}
            </Tag>
          </div>
          <div className="task-checkpoint-meta">
            <span>{kindLabels[checkpoint.kind]}</span>
            <span>{formatCheckpointTime(checkpoint.createdAt)}</span>
            {checkpoint.fileCount !== undefined && <span>{checkpoint.fileCount}{" " + ui("个文件")}</span>}
            {checkpoint.additions !== undefined && <span className="task-checkpoint-additions">+{checkpoint.additions}</span>}
            {checkpoint.deletions !== undefined && <span className="task-checkpoint-deletions">−{checkpoint.deletions}</span>}
            {checkpoint.resumedAt && <span>{ui("已续跑")}</span>}
          </div>
          {checkpoint.unavailableReason && <div className="task-checkpoint-warning">{productText(checkpoint.unavailableReason)}</div>}
        </div>
        <div className="task-checkpoint-actions">
          <Tooltip title={productText(checkpoint.unavailableReason) || ui("留在当前对话，从这个检查点继续任务；保留后续聊天和当前文件")}>
            <Button size="small" type="primary" icon={<PlayCircleOutlined />} disabled={running || busy || checkpoint.status === 'running' || Boolean(checkpoint.unavailableReason)} onClick={() => onResume(checkpoint)}>{ui("继续")}</Button>
          </Tooltip>
          <Tooltip title={productText(checkpoint.unavailableReason) || ui("从这个检查点创建独立分支，并在新对话继续任务")}>
            <Button size="small" color="primary" variant="outlined" icon={<BranchesOutlined />} disabled={running || busy || checkpoint.status === 'running' || Boolean(checkpoint.unavailableReason)} onClick={() => onBranch(checkpoint)}>{ui("分支")}</Button>
          </Tooltip>
        </div>
      </div>
    ),
  })) : []

  return (
    <div className="task-checkpoint-card">
      <button
        type="button"
        className="task-checkpoint-header"
        aria-label={expanded ? ui("收起任务检查点") : ui("展开任务检查点")}
        aria-expanded={expanded}
        aria-controls={timelineId}
        aria-describedby={progressId}
        onClick={() => setExpanded((current) => !current)}
      >
        <HistoryOutlined className="task-checkpoint-icon" />
        <strong>{ui("任务检查点")}</strong>
        <span id={progressId} className="task-checkpoint-progress">
          {running && <span>{ui("进行中")} · </span>}
          <span>{steps?.length
            ? `${ui("步骤")} ${steps.filter((step) => step.status === 'completed').length}/${steps.length}`
            : `${checkpoints.length} ${ui("个检查点")}`}</span>
        </span>
        {expanded ? <DownOutlined className="task-checkpoint-chevron" /> : <RightOutlined className="task-checkpoint-chevron" />}
      </button>
      <div id={timelineId} className="task-checkpoint-body" hidden={!expanded}>
        {expanded && (
          <Timeline
            items={items}
            styles={{ item: { paddingBottom: 12 }, itemRail: { borderColor: 'var(--color-border)' } }}
          />
        )}
      </div>
    </div>
  )
}
