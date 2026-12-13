import { useEffect, useState } from 'react'
import { Alert, Button, Empty, Form, Input, Modal, Popconfirm, Select, Space } from 'antd'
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
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const memory = catalog?.memories.find((item) => item.roleKey === roleKey)
  const sources = catalog?.sources ?? []
  const keyOf = (source: RoleMemory['source']) => JSON.stringify([source.conversationId, source.messageId])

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
  }
  const save = async (remove = false) => {
    const source = sources.find((item) => keyOf(item) === sourceKey) ?? (memory && keyOf(memory.source) === sourceKey ? memory.source : undefined)
    if (!roleKey || (!remove && !source)) return
    setError('')
    setSaving(true)
    try {
      await window.astraDesktop.saveRoleMemory(revision, workspaceId, roleKey, remove ? null : {
        ...fields, sourceConversationId: source!.conversationId, sourceMessageId: source!.messageId,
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
        <Button type="primary" loading={saving} disabled={!roleKey || !sourceKey || Object.values(fields).some((item) => !item.trim())}
          onClick={() => void save()}>{ui("确认保存流程")}</Button>
      </Space>}>
      {error && <Alert showIcon type="error" title={error} />}
      <Form layout="vertical">
        <Form.Item label={ui("项目角色")}>
          <Select aria-label={ui("项目角色")} value={roleKey || undefined} loading={!catalog && !error} disabled={!catalog || saving}
            options={roles.filter((item) => item.enabled).map((item) => ({ value: item.scope + ':' + item.id, label: item.name }))}
            onChange={selectRole} />
        </Form.Item>
        <Form.Item label={ui("已验证的来源")}>
          <Select aria-label={ui("已验证的来源")} value={sourceKey || undefined} disabled={!roleKey || saving}
            notFoundContent={<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("暂无能确认验证结果的回复")} />}
            options={[...new Map([...(memory ? [memory.source] : []), ...sources].map((item) => [keyOf(item), item])).values()]
              .map((item) => ({ value: keyOf(item), label: item.title + ' · ' + new Date(item.verifiedAt).toLocaleString() }))}
            onChange={(key) => {
              setSourceKey(key)
              setFields((current) => ({ ...current, steps: sources.find((item) => keyOf(item) === key)?.commands.join('\n') ?? '' }))
            }} />
          {memory && <Button type="link" size="small" onClick={() => onOpenConversation(memory.source.conversationId)}>{ui("打开来源对话")}</Button>}
        </Form.Item>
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
