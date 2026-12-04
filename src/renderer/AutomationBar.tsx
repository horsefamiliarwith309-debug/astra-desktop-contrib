import { ui } from '@shared/ui-language'
import { Button, Tooltip } from 'antd'
import { DesktopOutlined, PlayCircleOutlined, StopOutlined } from '@ant-design/icons'
import type { AutomationState } from '@shared/types'

interface Props {
  state: AutomationState
  busy: boolean
  onTakeover: () => void
  onResume: () => void
  onStop: () => void
}

export function AutomationBar({ state, busy, onTakeover, onResume, onStop }: Props) {
  if (state.mode === 'idle' && !state.error) return null
  const canResume = state.mode === 'human' || state.mode === 'stopped'
  const title = state.mode === 'human' ? ui("人工接管中") : state.mode === 'running' ? ui("桌面自动化运行中") : ui("桌面自动化已停止")
  const detail = state.error || state.lastAction || (state.mode === 'human' ? ui("自动鼠标和键盘操作已暂停，请直接操作目标应用。") : ui("正在等待下一步动作。"))
  return (
    <section className={`automation-bar automation-${state.mode}${state.error ? ' automation-error' : ''}`} aria-label={ui("桌面自动化状态")} role="status">
      <DesktopOutlined className="automation-bar-icon" />
      <div className="automation-bar-copy">
        <strong>{title}</strong>
        <span>{detail}</span>
        {state.activeApp && <small>{ui("当前应用：")}{state.activeApp}</small>}
      </div>
      <div className="automation-bar-actions">
        {canResume ? (
          <Button size="small" type="primary" icon={<PlayCircleOutlined />} loading={busy} onClick={onResume}>{ui("恢复自动化")}</Button>
        ) : (
          <Button size="small" icon={<DesktopOutlined />} loading={busy} onClick={onTakeover}>{ui("人工接管")}</Button>
        )}
        <Tooltip title={ui("停止桌面自动化")}><Button size="small" danger type="text" icon={<StopOutlined />} loading={busy} onClick={onStop} aria-label={ui("停止桌面自动化")} /></Tooltip>
      </div>
    </section>
  )
}
