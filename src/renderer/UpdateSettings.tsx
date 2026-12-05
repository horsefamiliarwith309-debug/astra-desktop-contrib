import { getUiLanguage, ui } from '@shared/ui-language'
import { useState, type ReactNode } from 'react'
import { Alert, App, Button, Progress } from 'antd'
import { CheckCircleOutlined, ReloadOutlined, RocketOutlined } from '@ant-design/icons'
import type { UpdatePhase, UpdateSnapshot } from '@shared/types'

interface UpdateSettingsProps {
  value: UpdateSnapshot
  onCheck: () => Promise<UpdateSnapshot>
  updating: boolean
  actionError: string
  onUpdate: () => void
}

const phaseLabels: Record<UpdatePhase, string> = {
  get idle() { return ui("尚未检查更新") },
  get checking() { return ui("正在检查更新…") },
  get available() { return ui("发现新版本") },
  get downloading() { return ui("正在下载更新…") },
  get downloaded() { return ui("更新已下载") },
  get installing() { return ui("正在安装并准备重启…") },
  get 'up-to-date'() { return ui("已是最新版本") },
  get unconfigured() { return ui("尚未配置更新源") },
  get unsupported() { return ui("当前环境不支持自动更新") },
  get error() { return ui("更新失败") },
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function UpdateSettings({ value, onCheck, updating, actionError, onUpdate }: UpdateSettingsProps) {
  const { message } = App.useApp()
  const [checking, setChecking] = useState(false)

  const check = async () => {
    setChecking(true)
    try {
      await onCheck()
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error))
    } finally {
      setChecking(false)
    }
  }

  const updateError = actionError || value.restartError || value.error
  const canUpdate = value.canDownload || value.canInstall || updating
  const canCheck = value.feedConfigured && !['unsupported', 'downloading', 'downloaded', 'installing'].includes(value.phase)
  const checkAction: ReactNode = (
    <Button
      className={canUpdate ? undefined : "update-primary-action"}
      type={canUpdate ? "default" : "primary"}
      icon={value.phase === 'up-to-date' ? <CheckCircleOutlined /> : <ReloadOutlined />}
      loading={checking || value.phase === 'checking'}
      disabled={!canCheck || updating}
      onClick={() => void check()}
    >
      {value.phase === 'checking' ? ui("检查中") : ui("检查更新")}
    </Button>
  )

  return (
    <div className="update-settings">
      <div className="update-version-row">
        <div><strong>{ui("应用更新")}</strong><p className="settings-help">{ui("当前版本") + " "}{value.currentVersion}</p></div>
        <span className="update-phase" aria-live="polite">{phaseLabels[value.phase]}</span>
      </div>

      {value.phase === 'unconfigured' && <Alert type="info" showIcon title={ui("请使用 DMG 手动更新")} description={ui("此安装包未启用在线更新，请从发布渠道下载新版。")} />}
      {value.phase === 'unsupported' && <Alert type="warning" showIcon title={ui("仅安装版支持自动更新")} description={ui("请使用已安装的 Astra Desktop 应用检查和安装更新。")} />}
      {updateError && value.phase !== 'unsupported' && value.phase !== 'unconfigured' && <Alert type="error" showIcon title={ui("更新未完成")} description={updateError} />}
      {value.phase === 'available' && <Alert type="info" showIcon title={ui`发现版本 ${value.availableVersion || ''}`} description={ui("更新包会在下载时校验完整性，安装前不会改动当前应用。")} />}
      {value.phase === 'downloaded' && <Alert type="success" showIcon title={ui`版本 ${value.availableVersion || ''} 已准备安装`} description={ui("点击“更新并重启”后自动替换应用并重新打开。")} />}

      {value.phase === 'downloading' && (
        <div className="update-progress">
          <Progress percent={Math.round(value.progress?.percent || 0)} status="active" />
          <div className="update-progress-meta"><span>{formatBytes(value.progress?.transferred || 0)} / {formatBytes(value.progress?.total || 0)}</span><span>{formatBytes(value.progress?.bytesPerSecond || 0)}/s</span></div>
        </div>
      )}

      {value.releaseNotes && value.phase !== 'downloading' && <div className="update-release-notes">{value.releaseNotes}</div>}

      <div className="update-actions">
        {canUpdate && <Button className="update-primary-action" type="primary" icon={<RocketOutlined />} loading={updating} disabled={checking} onClick={onUpdate}>{ui("更新并重启")}</Button>}
        {checkAction}
      </div>
      {value.feedConfigured && value.phase !== 'unsupported' && <p className="settings-help">{ui("应用运行时会自动检查更新。")}</p>}
      {value.checkedAt && <p className="settings-help">{ui("上次检查：")}{new Date(value.checkedAt).toLocaleString(getUiLanguage())}</p>}

    </div>
  )
}
