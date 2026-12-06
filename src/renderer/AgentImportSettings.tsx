import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Modal, Progress, Tabs } from 'antd'
import type { AgentImportProgress, AgentImportSource, CodexDetection, CodexImportResult } from '@shared/types'
import { productText, ui } from '@shared/ui-language'
import { CodexImportSelectionModal, type CodexImportSelection } from './CodexImportSelectionModal'
import { codexImportItems, codexImportPercent, codexSelectionLabel } from './codex-import-view'

const sources: Array<{ key: AgentImportSource; label: string }> = [
  { key: 'workbuddy', label: 'WorkBuddy' },
  { key: 'pi', label: 'Pi' },
  { key: 'qoder', label: 'Qoder' },
]

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function AgentImportSettings() {
  const [active, setActive] = useState<AgentImportSource>('workbuddy')
  const [detections, setDetections] = useState<Partial<Record<AgentImportSource, CodexDetection>>>({})
  const [selections, setSelections] = useState<Partial<Record<AgentImportSource, CodexImportSelection>>>({})
  const [includeArchived, setIncludeArchived] = useState(false)
  const [selectionOpen, setSelectionOpen] = useState(false)
  const [detecting, setDetecting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [progress, setProgress] = useState<AgentImportProgress | null>(null)
  const [result, setResult] = useState<CodexImportResult | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const label = sources.find((source) => source.key === active)?.label || active
  const detection = detections[active] || null
  const selection = selections[active] || null
  const items = detection ? codexImportItems(detection, selection) : []

  const detect = useCallback(async (source: AgentImportSource) => {
    setDetecting(true)
    setError('')
    try {
      const next = await window.astraDesktop.detectAgentImport(source, { includeArchived })
      setDetections((current) => ({ ...current, [source]: next }))
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setDetecting(false)
    }
  }, [includeArchived])

  useEffect(() => {
    setResult(null)
    setNotice('')
    setError('')
    setProgress(null)
    void detect(active)
  }, [active, detect])

  useEffect(() => window.astraDesktop.onAgentImportProgress((event) => {
    if (event.source === active) setProgress(event)
  }), [active])

  const refreshSnapshot = async () => {
    await window.astraDesktop.refreshSnapshot()
    await detect(active)
  }

  const runImport = async () => {
    if (!selection) return
    setImporting(true)
    setResult(null)
    setNotice('')
    setError('')
    setProgress({ source: active, phase: 'preparing', current: 0, startedAt: new Date().toISOString() })
    try {
      const next = await window.astraDesktop.importAgent(active, { includeArchived, ...selection })
      setResult(next)
      await refreshSnapshot()
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setImporting(false)
      setProgress(null)
    }
  }

  const runReset = async () => {
    setResetting(true)
    setError('')
    setNotice('')
    try {
      const next = await window.astraDesktop.resetAgentImport(active)
      setResult(null)
      setNotice(ui`已清除 ${next.removedConversations} 条会话和 ${next.removedWorkspaces} 个工作区`)
      await refreshSnapshot()
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setResetting(false)
      setResetOpen(false)
    }
  }

  return (
    <section className="import-section agent-import-settings">
      <div className="import-section-heading">
        <h3>{ui("从其他 Agent 导入")}</h3>
        <span>{ui("选择工作区与会话，以轻量方式导入；来源数据保持只读。")}</span>
      </div>
      <Tabs
        activeKey={active}
        onChange={(key) => {
          setActive(key as AgentImportSource)
          setSelectionOpen(false)
        }}
        items={sources.map((source) => ({
          key: source.key,
          label: source.label,
          disabled: source.key !== active && (importing || resetting),
        }))}
      />
      <div className="source-detail">
        <span>{ui("可选择工作区、会话与能力资源；未映射的资源不会显示为可导入。")}</span>
        <Button disabled={importing || resetting} loading={detecting} onClick={() => void detect(active)}>{ui("重新检测")}</Button>
      </div>
      {active === 'qoder' && (
        <div className="source-detail">
          <span>{ui("已归档会话")}</span>
          <Button type="text" onClick={() => setIncludeArchived((value) => !value)} disabled={importing || resetting}>
            {includeArchived ? ui("检测时排除") : ui("检测时包含")}
          </Button>
        </div>
      )}
      {error && <Alert type="error" showIcon title={ui("导入操作失败")} description={productText(error)} />}
      {notice && <Alert type="success" showIcon title={notice} />}
      {detection?.warnings?.map((warning) => <Alert key={warning} type="warning" showIcon title={productText(warning)} />)}
      {detection && !detection.available && <Alert type="info" showIcon title={ui`未检测到可用的 ${label} 数据源`} />}
      {detection?.available && (
        <>
          <div className="source-detail">
            <span>{ui`可导入 ${detection.allowedWorkspaces} 个工作区、${detection.allowedConversations} 条会话`}</span>
            <span>{ui`完整 ${detection.fullConversations} 条 · 仅元数据 ${detection.metadataOnlyConversations} 条`}</span>
          </div>
          <div className="source-detail">
            <Button disabled={importing || resetting} onClick={() => setSelectionOpen(true)}>{ui("选择导入内容")}</Button>
            <Button type="primary" disabled={!selection || importing || resetting} loading={importing} onClick={() => void runImport()}>{ui("导入数据")}</Button>
            <Button type="text" danger disabled={importing || resetting} onClick={() => setResetOpen(true)}>{ui`清除已导入的 ${label} 数据`}</Button>
          </div>
          {selection && (
            <div className="source-detail">
              <strong>{codexSelectionLabel(detection, selection)}</strong>
              <span>{items.filter(([, detail]) => !String(detail).includes('不导入')).length} {ui("个类别包含所选项")}</span>
            </div>
          )}
        </>
      )}
      {importing && progress && <Progress percent={codexImportPercent(progress)} status="active" />}
      {result && (
        <Alert
          type={result.failed ? 'warning' : 'success'}
          showIcon
          title={result.failed ? ui("导入完成，但有失败项") : ui("导入完成")}
          description={ui`新增 ${result.imported} · 更新 ${result.updated} · 未变化 ${result.unchanged} · 失败 ${result.failed}`}
        />
      )}
      <Modal
        open={resetOpen}
        title={ui`清除已导入的 ${label} 数据？`}
        okText={ui("清除")}
        okButtonProps={{ danger: true }}
        cancelText={ui("取消")}
        cancelButtonProps={{ disabled: resetting }}
        confirmLoading={resetting}
        onCancel={() => setResetOpen(false)}
        onOk={() => void runReset()}
      >
        <p>{ui("只删除 Astra 内该来源的会话、工作区和快照，不修改来源应用数据。")}</p>
      </Modal>
      {detection && (
        <CodexImportSelectionModal
          open={selectionOpen}
          detection={detection}
          sourceLabel={label}
          supportsWorkspaceSkills={false}
          initialSelection={selection}
          onCancel={() => setSelectionOpen(false)}
          onConfirm={(next) => {
            setSelections((current) => ({ ...current, [active]: next }))
            setSelectionOpen(false)
            setResult(null)
            setNotice('')
          }}
        />
      )}
    </section>
  )
}
