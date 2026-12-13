import { useState } from 'react'
import { Alert, Button, Card, Form, Input, Modal, Popconfirm, Space, Tag } from 'antd'
import type { AgentRelay, AgentRelayStage, DesktopSnapshot } from '@shared/types'
import { productText, ui } from '@shared/ui-language'

const stageLabel = (stage: AgentRelayStage) => (
  stage === 'implement' ? ui("实现") : stage === 'review' ? ui("独立验收") : ui("返修")
)

export function AgentRelayPanel({ snapshot, conversationId, onOpenConversation }: {
  snapshot: DesktopSnapshot
  conversationId: string
  onOpenConversation: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [goal, setGoal] = useState('')
  const [acceptance, setAcceptance] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const relay = snapshot.agentRelays?.find((item) => item.originId === conversationId)
  const source = snapshot.conversations.find((item) => item.id === conversationId)
  if (!source || source.archivedAt || source.delegatedWorkspace || source.scheduledTaskId || source.snapshotReadError) return null

  const label = (value: AgentRelay['state']) => {
    switch (value) {
      case 'running': return ui("运行中")
      case 'completed': return ui("验收通过")
      case 'cancelled': return ui("已取消")
      case 'blocked': return ui("等待处理")
    }
  }

  const act = async (action: () => Promise<void>, after?: () => void) => {
    setBusy(true)
    setError('')
    try {
      await action()
      after?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setBusy(false) }
  }
  return (
    <div className="agent-relay-panel">
      {relay && <Card size="small" title={ui("多 Agent 接力")} extra={<Tag>{label(relay.state)}</Tag>}>
        <p>{relay.goal}</p>
        {relay.reason && <Alert type="warning" showIcon title={productText(relay.reason)} />}
        <ol>{relay.steps.map((step) => {
          const task = snapshot.collaborationTasks?.find((item) => item.id === step.taskId)
          const approval = snapshot.approvals.some((item) => item.conversationId === task?.targetConversationId)
          const status = approval ? ui("等待审批") : step.verdict === 'pass' ? ui("验收通过") : step.verdict === 'fail' ? ui("验收失败")
            : task?.status === 'completed' ? ui("已完成") : task?.status === 'failed' ? ui("失败")
              : task?.status === 'interrupted' ? ui("已停止") : task?.status === 'running' ? ui("运行中") : ui("排队")
          return <li key={step.taskId}>
            <Space wrap>
              <strong>{stageLabel(step.stage)}</strong><Tag>{status}</Tag>
              {step.commit && <code title={step.commit}>{step.commit.slice(0, 10)}</code>}
              {task && <Button type="link" size="small" onClick={() => onOpenConversation(task.targetConversationId)}>{ui("打开任务对话")}</Button>}
            </Space>
            {(task?.result || task?.error) && <details><summary>{ui("查看交接证据")}</summary><p>{task.error || task.result}</p></details>}
          </li>
        })}</ol>
        {relay.state === 'running' && <Popconfirm title={ui("取消本次接力？")}
          onConfirm={() => void act(() => window.astraDesktop.cancelAgentRelay(snapshot.authRevision, relay.id))}>
          <Button danger size="small" loading={busy}>{ui("取消接力")}</Button>
        </Popconfirm>}
      </Card>}
      {!open && error && <Alert type="error" title={error} showIcon />}
      {relay?.state !== 'running' && <Button size="small" onClick={() => { setError(''); setOpen(true) }}>{ui("启动多 Agent 接力")}</Button>}
      {open && <Modal open title={ui("启动多 Agent 接力")} width={560} onCancel={() => !busy && setOpen(false)}
        onOk={() => void act(() => window.astraDesktop.startAgentRelay(snapshot.authRevision, conversationId, goal, acceptance), () => {
          setOpen(false); setGoal(''); setAcceptance('')
        })}
        okText={ui("启动")} cancelText={ui("取消")} confirmLoading={busy}
        okButtonProps={{ disabled: !goal.trim() || !acceptance.trim() }}>
        {error && <Alert type="error" title={error} showIcon />}
        <Form layout="vertical">
          <Form.Item label={ui("任务目标")}>
            <Input.TextArea aria-label={ui("任务目标")} value={goal} autoSize={{ minRows: 3, maxRows: 7 }} maxLength={3500} onChange={(event) => setGoal(event.target.value)} />
          </Form.Item>
          <Form.Item label={ui("验收标准")}>
            <Input.TextArea aria-label={ui("验收标准")} value={acceptance} autoSize={{ minRows: 3, maxRows: 7 }} maxLength={3500} onChange={(event) => setAcceptance(event.target.value)} />
          </Form.Item>
        </Form>
        <p>{ui("在独立 worktree 实现，由另一会话只读验收。失败时自动返修一次。")}</p>
      </Modal>}
    </div>
  )
}
