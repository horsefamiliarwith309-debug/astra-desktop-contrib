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
  idle: '尚未检查更新',
  checking: '正在检查更新…',
  available: '发现新版本',
  downloading: '正在下载更新…',
  downloaded: '更新已下载',
  installing: '正在安装并准备重启…',
  'up-to-date': '已是最新版本',
  unconfigured: '尚未配置更新源',
  unsupported: '当前环境不支持自动更新',
  error: '更新失败',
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
  let primaryAction: ReactNode
  if (value.canDownload || value.canInstall || updating) {
    primaryAction = (
      <Button className="update-primary-action" type="primary" icon={<RocketOutlined />} loading={updating} disabled={checking} onClick={onUpdate}>更新并重启</Button>
    )
  } else {
    primaryAction = (
      <Button
        className="update-primary-action"
        type="primary"
        icon={value.phase === 'up-to-date' ? <CheckCircleOutlined /> : <ReloadOutlined />}
        loading={checking || value.phase === 'checking'}
        disabled={checking || !value.feedConfigured || value.phase === 'unsupported' || value.phase === 'installing'}
        onClick={() => void check()}
      >
        {value.phase === 'checking' ? '检查中' : '检查更新'}
      </Button>
    )
  }

  return (
    <div className="update-settings">
      <div className="update-version-row">
        <div><strong>应用更新</strong><p className="settings-help">当前版本 {value.currentVersion}</p></div>
        <span className="update-phase" aria-live="polite">{phaseLabels[value.phase]}</span>
      </div>

      {value.phase === 'unconfigured' && <Alert type="info" showIcon title="请使用 DMG 手动更新" description="此安装包未启用在线更新，请从发布渠道下载新版。" />}
      {value.phase === 'unsupported' && <Alert type="warning" showIcon title="仅安装版支持自动更新" description="请使用已安装的 Astra Desktop 应用检查和安装更新。" />}
      {updateError && value.phase !== 'unsupported' && value.phase !== 'unconfigured' && <Alert type="error" showIcon title="更新未完成" description={updateError} />}
      {value.phase === 'available' && <Alert type="info" showIcon title={`发现版本 ${value.availableVersion || ''}`} description="更新包会在下载时校验完整性，安装前不会改动当前应用。" />}
      {value.phase === 'downloaded' && <Alert type="success" showIcon title={`版本 ${value.availableVersion || ''} 已准备安装`} description="点击“更新并重启”后自动替换应用并重新打开。" />}

      {value.phase === 'downloading' && (
        <div className="update-progress">
          <Progress percent={Math.round(value.progress?.percent || 0)} status="active" />
          <div className="update-progress-meta"><span>{formatBytes(value.progress?.transferred || 0)} / {formatBytes(value.progress?.total || 0)}</span><span>{formatBytes(value.progress?.bytesPerSecond || 0)}/s</span></div>
        </div>
      )}

      {value.releaseNotes && value.phase !== 'downloading' && <div className="update-release-notes">{value.releaseNotes}</div>}

      <div className="update-actions">{primaryAction}</div>
      {value.checkedAt && <p className="settings-help">上次检查：{new Date(value.checkedAt).toLocaleString('zh-CN')}</p>}

    </div>
  )
}
