import { useEffect, useState } from 'react'
import { Alert, Button, Checkbox, Empty, Form, Input, Modal, Popconfirm, Select, Space } from 'antd'
import type { ResolvedDelegatedAgent, RoleMemory } from '@shared/types'
import { ui } from '@shared/ui-language'

const empty = { steps: '', acceptance: '', delivery: '' }

export function RoleMemoryEditor({ workspaceId, revision, roles, onClose, onOpenConversation }: {
  workspaceId: string
  revision: number
  roles: ResolvedDelegatedAgent[]
  onClose: () => void
  onOpenConversation: (id: string) => void
}) {
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof window.astraDesktop.readRoleMemories>>>()
  const [roleKey, setRoleKey] = useState('')
  const [sourceKey, setSourceKey] = useState('')
  const [fields, setFields] = useState(empty)
  const [legacyConfirmed, setLegacyConfirmed] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const memory = catalog?.memories.find((item) => item.roleKey === roleKey)
  const sources = catalog ? [...catalog.sources, ...catalog.legacySources] : []
  const keyOf = (source: RoleMemory['source']) => JSON.stringify([source.conversationId, source.messageId])
  const sourceOptions = [...new Map([...sources, ...(memory ? [memory.source] : [])].map((item) => [keyOf(item), item])).values()]
  const selectedSource = sourceOptions.find((item) => keyOf(item) === sourceKey)
  const legacySelected = selectedSource?.verification === 'legacy-requires-confirmation' || selectedSource?.verification === 'user-confirmed-legacy'
  const sourceLabel = (source: RoleMemory['source']) => source.title
    + (source.verification === 'legacy-requires-confirmation' ? ' · ' + ui('历史来源，待确认') : source.verification === 'user-confirmed-legacy' ? ' · ' + ui('历史来源，已确认') : '')
    + ' · ' + new Date(source.verifiedAt).toLocaleString()

  useEffect(() => {
    let current = true
    void window.astraDesktop.readRoleMemories(revision, workspaceId).then((loaded) => {
      if (current) setCatalog(loaded)
    }, (cause) => { if (current) setError(String(cause)) })
    return () => { current = false }
  }, [revision, workspaceId])

  const selectRole = (key: string) => {
    const existing = catalog?.memories.find((item) => item.roleKey === key)
    setRoleKey(key)
    setSourceKey(existing ? keyOf(existing.source) : '')
    setFields(existing ? { steps: existing.steps, acceptance: existing.acceptance, delivery: existing.delivery } : empty)
    setLegacyConfirmed(existing?.source.verification === 'user-confirmed-legacy')
  }
  const save = async (remove = false) => {
    if (!roleKey || (!remove && !selectedSource)) return
    setError('')
    setSaving(true)
    try {
      await window.astraDesktop.saveRoleMemory(revision, workspaceId, roleKey, remove ? null : {
        ...fields, sourceConversationId: selectedSource!.conversationId, sourceMessageId: selectedSource!.messageId,
        ...(legacySelected && legacyConfirmed ? { confirmLegacySource: true } : {}),
      })
      onClose()
    } catch (cause) {
      setError(String(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open title={ui("项目角色记忆")} onCancel={onClose} width={640}
      footer={<Space>
        {memory && <Popconfirm title={ui("删除这条角色记忆？")} onConfirm={() => void save(true)}><Button danger disabled={saving}>{ui("删除")}</Button></Popconfirm>}
        <Button onClick={onClose}>{ui("取消")}</Button>
        <Button type="primary" loading={saving} disabled={!roleKey || !sourceKey || (legacySelected && !legacyConfirmed) || Object.values(fields).some((item) => !item.trim())}
          onClick={() => void save()}>{ui("确认保存流程")}</Button>
      </Space>}>
      {error && <Alert showIcon type="error" title={error} />}
      <Form layout="vertical">
        <Form.Item label={ui("项目角色")}>
          <Select aria-label={ui("项目角色")} value={roleKey || undefined} loading={!catalog && !error} disabled={!catalog || saving}
            options={roles.filter((item) => item.enabled).map((item) => ({ value: item.scope + ':' + item.id, label: item.name }))}
            onChange={selectRole} />
        </Form.Item>
        <Form.Item label={ui("验证来源")}>
          <Select aria-label={ui("验证来源")} value={sourceKey || undefined} disabled={!roleKey || saving}
            notFoundContent={<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("暂无可用的已验证或历史回复")} />}
            options={sourceOptions.map((item) => ({ value: keyOf(item), label: sourceLabel(item) }))}
            onChange={(key) => {
              const source = sourceOptions.find((item) => keyOf(item) === key)
              setSourceKey(key)
              setLegacyConfirmed(source?.verification === 'user-confirmed-legacy')
              setFields((current) => ({ ...current, steps: source?.commands.join('\n') ?? '' }))
            }} />
          {selectedSource && <Button type="link" size="small" onClick={() => onOpenConversation(selectedSource.conversationId)}>{ui("打开来源对话")}</Button>}
        </Form.Item>
        {legacySelected && <Form.Item label={ui("历史来源确认")}
          extra={ui("这条历史回复未记录命令退出码；确认只代表你认可该来源，不代表命令成功退出。")}>
          <Checkbox aria-label={ui("确认历史来源")} checked={legacyConfirmed} disabled={saving}
            onChange={(event) => setLegacyConfirmed(event.target.checked)}>
            {ui("我已核对这条历史回复，确认将其作为角色记忆来源。")}
          </Checkbox>
        </Form.Item>}
        {([
          ['steps', ui("执行步骤")], ['acceptance', ui("验收标准")], ['delivery', ui("交付格式")],
        ] as const).map(([key, label]) => (
          <Form.Item label={label} key={key}>
            <Input.TextArea aria-label={label} rows={3} maxLength={3000} value={fields[key]} disabled={!sourceKey || saving}
              onChange={(event) => setFields((current) => ({ ...current, [key]: event.target.value }))} />
          </Form.Item>
        ))}
      </Form>
    </Modal>
  )
}
