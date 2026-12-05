import { ui } from '@shared/ui-language'
import { useEffect, useState } from 'react'
import { Alert, Button, Input, Modal, Select } from 'antd'
import { SendOutlined } from '@ant-design/icons'
import type { CollaborationTask, Conversation, DelegatedTaskWorkspace, ResolvedDelegatedAgent } from '@shared/types'

export function ConversationDispatchModal({
  origin,
  target,
  onClose,
  onDispatched,
}: {
  origin: Conversation
  target: Conversation | "new" | null
  onClose: () => void
  onDispatched: (task: CollaborationTask) => void
}) {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [taskMode, setTaskMode] = useState<DelegatedTaskWorkspace['mode']>('read-only')
  const [agents, setAgents] = useState<ResolvedDelegatedAgent[]>([])
  const [agentId, setAgentId] = useState<string>()
  const [catalogError, setCatalogError] = useState('')
  const [instruction, setInstruction] = useState('')
  const [dispatching, setDispatching] = useState(false)
  const [error, setError] = useState('')

  const targetId = target === 'new' ? target : target?.id
  useEffect(() => {
    setInstruction('')
    setError('')
    setRequestId(crypto.randomUUID())
    setAgentId(undefined)
    setTaskMode('read-only')
  }, [origin.id, targetId])

  useEffect(() => {
    if (targetId !== 'new') return
    let active = true
    setAgents([])
    setCatalogError('')
    void window.astraDesktop.readDelegatedAgents(origin.workspaceId).then(({ effective }) => {
      if (active) setAgents(effective.filter((agent) => agent.enabled))
    }).catch((cause: unknown) => {
      if (active) setCatalogError(cause instanceof Error ? cause.message : String(cause))
    })
    return () => { active = false }
  }, [origin.workspaceId, targetId])

  const submit = async () => {
    if (!target || !instruction.trim() || dispatching) return
    setDispatching(true)
    setError('')
    try {
      const task = await window.astraDesktop.dispatchConversationInstruction(origin.id, target === "new" ? null : target.id, instruction.trim(), requestId, target === "new" ? taskMode : undefined, agentId)
      if (task.status === 'failed') {
        setRequestId(crypto.randomUUID())
        setError(task.error || ui("派发失败，请检查目标对话后重试。"))
        return
      }
      onDispatched(task)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setDispatching(false)
    }
  }

  return (
    <Modal
      title={<span><SendOutlined />{" " + ui("派发协作任务")}</span>}
      open={Boolean(target)}
      onCancel={() => !dispatching && onClose()}
      width={560}
      destroyOnHidden
      footer={[
        <Button key="cancel" disabled={dispatching} onClick={onClose}>{ui("取消")}</Button>,
        <Button key="submit" type="primary" icon={<SendOutlined />} loading={dispatching} disabled={!instruction.trim()} onClick={() => void submit()}>{ui("派发任务")}</Button>,
      ]}
    >
      {target && (
        <div className="dispatch-editor">
          <div className="dispatch-route">
            <span>{ui("来源")}<strong title={origin.title}>{origin.title}</strong></span>
            <span>{ui("目标")}<strong title={target === "new" ? undefined : target.title}>{target === "new" ? ui("新建独立子会话") : target.title}</strong></span>
          </div>
          {error && <Alert type="error" showIcon title={ui("派发失败")} description={error} />}
          {target === 'new' && (
            <>
              {catalogError && <Alert type="warning" showIcon title={ui("无法读取自定义 Agent")} description={catalogError} />}
              {agents.length > 0 && <Select allowClear value={agentId} aria-label={ui("自定义 Agent")} placeholder={ui("选择 Agent（可选）")}
                options={agents.map((agent) => ({ value: agent.id, label: `${agent.name} · ${agent.scope === 'project' ? ui("项目级") : ui("用户级")}` }))}
                onChange={(value) => setAgentId(value)} />}
              <Select value={agents.find((agent) => agent.id === agentId)?.mode ?? taskMode}
                aria-label={ui("子任务执行方式")} disabled={Boolean(agentId)}
                options={[
                  { value: 'read-only', label: ui("只读 · 共享工作目录") },
                  { value: 'worktree', label: ui("可写 · 独立 Git worktree") },
                ]}
                onChange={setTaskMode} />
              <div className="dispatch-note">{ui("本地写入限制需要 macOS。可写任务从 Git HEAD 开始。")}</div>
            </>
          )}
          <Input.TextArea
            autoFocus
            aria-label={ui("协作任务内容")}
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            autoSize={{ minRows: 5, maxRows: 12 }}
            maxLength={12_000}
            placeholder={ui("输入需要目标对话完成的任务")}
          />
          <div className="dispatch-note">{target === "new" ? ui("子任务使用独立会话，结果回传到来源对话。") : ui("目标忙碌时会排队，结果将回传到来源对话。")}</div>
        </div>
      )}
    </Modal>
  )
}
