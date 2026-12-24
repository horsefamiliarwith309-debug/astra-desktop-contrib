import { useRef, useState } from 'react'
import { Alert, Button, Input, Popconfirm, Select } from 'antd'
import type { Conversation, SubagentAction, SubagentActionResult } from '@shared/types'
import { productText, ui } from '@shared/ui-language'

export function SubagentActions({ child, canControl, retryTarget, onAct, onOpen }: {
  child: Conversation
  canControl: boolean
  retryTarget?: string
  onAct: (action: SubagentAction) => Promise<SubagentActionResult>
  onOpen: (conversationId: string) => void
}) {
  const [guiding, setGuiding] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [text, setText] = useState('')
  const [scope, setScope] = useState<'read-only' | 'worktree'>('read-only')
  const [busy, setBusy] = useState<SubagentAction['action'] | null>(null)
  const [receipt, setReceipt] = useState<SubagentActionResult['status']>()
  const [failure, setFailure] = useState('')
  const intent = useRef<{ id: string; text: string } | null>(null)
  const committing = useRef(false)
  const status = child.subagent?.status
  const instructionAvailable = child.messages.some((item) => item.role === 'user' && item.text.trim())

  const execute = async (command: SubagentAction) => {
    if (committing.current) return
    committing.current = true
    setBusy(command.action)
    setFailure('')
    setReceipt(undefined)
    try {
      const result = await onAct(command)
      setReceipt(result.status)
      if (result.status === 'retried') onOpen(result.conversationId)
      if (result.status === 'accepted') {
        setGuiding(false)
        setText('')
        intent.current = null
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      setFailure(productText(message.replace(/^.*?: Error: /, '')))
    } finally {
      setBusy(null)
      committing.current = false
    }
  }

  const terminateButton = (
    <Popconfirm
      title={ui("彻底终止此子智能体？")}
      description={ui("终止后不能继续原运行，只能使用原任务指令单独重跑。")}
      okText={ui("彻底终止")}
      cancelText={ui("取消")}
      okButtonProps={{ danger: true }}
      onConfirm={() => execute({ action: 'terminate' })}
    >
      <Button danger loading={busy === 'terminate'} disabled={Boolean(busy) || receipt === 'stopping'}>{ui("彻底终止")}</Button>
    </Popconfirm>
  )

  return (
    <div className="subagent-actions">
      {status === 'running' && !canControl && <span role="status">{ui("尚无法控制此子智能体。")}</span>}
      {status === 'paused' && !canControl && <span role="status">{ui("当前无法继续此子智能体，请确认原会话和 Astra 登录状态。")}</span>}
      {status === 'running' && canControl && (
        <>
          <Button disabled={Boolean(busy) || receipt === 'stopping'} onClick={() => setGuiding((value) => !value)}>
            {ui("补充指令")}
          </Button>
          <Popconfirm
            title={ui("停止后可继续此子智能体？")}
            description={ui("将暂停原运行，保留上下文、执行记录和工作区状态。")}
            okText={ui("停止")}
            cancelText={ui("取消")}
            onConfirm={() => execute({ action: 'stop' })}
          >
            <Button loading={busy === 'stop'} disabled={Boolean(busy) || receipt === 'stopping'}>{ui("停止（可继续）")}</Button>
          </Popconfirm>
          {terminateButton}
          {guiding && (
            <form className="subagent-action-form" onSubmit={(event) => {
              event.preventDefault()
              const clean = text.trim()
              if (!clean) return
              if (intent.current?.text !== clean) intent.current = { id: crypto.randomUUID(), text: clean }
              void execute({ action: 'guide', intentId: intent.current.id, text: clean })
            }}>
              <label>{ui("补充指令")}<Input.TextArea rows={3} maxLength={8000} value={text} onChange={(event) => setText(event.target.value)} /></label>
              <Button htmlType="submit" type="primary" loading={busy === 'guide'} disabled={!text.trim() || Boolean(busy)}>
                {ui("发送给此子智能体")}
              </Button>
            </form>
          )}
        </>
      )}
      {status === 'paused' && canControl && (
        <>
          <Button type="primary" loading={busy === 'resume'} disabled={Boolean(busy)} onClick={() => void execute({ action: 'resume' })}>
            {ui("继续工作")}
          </Button>
          {terminateButton}
          <span>{ui("已保留原上下文和工作记录，将继续原运行。")}</span>
        </>
      )}
      {retryTarget ? (
        <Button onClick={() => onOpen(retryTarget)}>{ui("打开重跑会话")}</Button>
      ) : (status === 'failed' || status === 'stopped') && (
        instructionAvailable ? (
          <>
            <Button onClick={() => setRetrying((value) => !value)} disabled={Boolean(busy)}>{ui("单独重跑")}</Button>
            {retrying && (
              <div className="subagent-action-form">
                <label>
                  {ui("任务工作区")}
                  <Select aria-label={ui("任务工作区")} value={scope} onChange={setScope} options={[
                    { value: 'read-only', label: ui("只读") },
                    { value: 'worktree', label: ui("可写 · 独立 Git worktree") },
                  ]} />
                </label>
                <p>{ui("使用原任务指令启动独立协作会话，不会恢复原运行。")}</p>
                <Button type="primary" loading={busy === 'retry'} onClick={() => void execute({ action: 'retry', scope })}>
                  {ui("确认重跑")}
                </Button>
              </div>
            )}
          </>
        ) : <span>{ui("原任务指令不可用，无法重跑。")}</span>
      )}
      {receipt === 'accepted' && <span role="status">{ui("Astra 已受理补充指令。")}</span>}
      {receipt === 'paused' && <span role="status">{ui("子智能体已暂停，可继续原任务。")}</span>}
      {receipt === 'resumed' && <span role="status">{ui("Astra 已恢复原子智能体运行。")}</span>}
      {receipt === 'stopping' && <span role="status">{ui("Astra 已受理终止请求，等待运行结束。")}</span>}
      {receipt === 'stopped' && <span role="status">{ui("子智能体已彻底终止。")}</span>}
      {failure && <Alert className="subagent-action-form" showIcon type="error" title={failure} />}
    </div>
  )
}
