import { useEffect, useState } from 'react'
import { Alert, Input, Modal, Select, Space } from 'antd'
import { ui } from '@shared/ui-language'
import type { DelegatedAgentCatalog, DelegatedAgentScope } from '@shared/types'

const emptyCatalog: DelegatedAgentCatalog = { project: [], user: [], effective: [] }

export function DelegatedAgentEditor({ workspaceId, onClose }: {
  workspaceId: string; onClose: () => void
}) {
  const [scope, setScope] = useState<DelegatedAgentScope>('project')
  const [catalog, setCatalog] = useState(emptyCatalog)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let active = true
    void window.astraDesktop.readDelegatedAgents(workspaceId).then((value) => {
      if (!active) return
      setCatalog(value)
      setDraft(JSON.stringify({ version: 1, agents: value.project }, null, 2))
      setReady(true)
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : String(cause))
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [workspaceId])

  async function save() {
    setSaving(true)
    setError('')
    try {
      await window.astraDesktop.saveDelegatedAgents(workspaceId, scope, draft)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open title={ui("自定义 Agent")} width={640} onCancel={onClose} onOk={() => void save()}
      okText={ui("保存")} cancelText={ui("取消")} confirmLoading={saving} okButtonProps={{ disabled: loading || !ready }}>
      <Space orientation="vertical" size="middle" className="delegated-agent-editor">
        <Select aria-label={ui("Agent 定义范围")} value={scope} disabled={!ready || saving} className="delegated-agent-scope"
          options={[{ value: 'project', label: ui("项目级") }, { value: 'user', label: ui("用户级") }]}
          onChange={(value: DelegatedAgentScope) => {
            setScope(value)
            setDraft(JSON.stringify({ version: 1, agents: catalog[value] }, null, 2))
          }}
        />
        <p className="dispatch-note">{ui("同 ID 的项目级定义优先。修改只影响之后创建的子会话。")}</p>
        {error && <Alert type="error" showIcon title={error} />}
        <Input.TextArea aria-label={ui("Agent 定义 JSON")} rows={12} value={draft} readOnly={!ready || saving}
          onChange={(event) => setDraft(event.target.value)} />
        {catalog.effective.length > 0 && <ul>{catalog.effective.map((agent) => (
          <li key={agent.id}>{agent.name} ({agent.id}) · {agent.scope === 'project' ? ui("项目级") : ui("用户级")} · {agent.maxMinutes} {ui("分钟")}{agent.maxSteps ? ` · ${agent.maxSteps} ${ui("轮")}` : ''}{agent.allowedTools !== undefined ? ` · ${agent.allowedTools.length} ${ui("项工具")}` : ''}{agent.remoteAccess === 'deny' ? ' · ' + ui("禁用网页工具") : ''}{!agent.enabled ? ' · ' + ui("已停用") : ''}</li>
        ))}</ul>}
      </Space>
    </Modal>
  )
}
