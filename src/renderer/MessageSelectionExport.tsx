import { useState } from 'react'
import { Alert, Button, Checkbox, Modal, Pagination } from 'antd'
import type { ChatMessage, Conversation } from '@shared/types'
import { productText, ui } from '@shared/ui-language'

const PAGE_SIZE = 12

function roleLabel(role: ChatMessage['role']) {
  if (role === 'user') return ui("用户")
  return role === 'assistant' ? ui("助手") : ui("系统")
}

export function MessageSelectionExport({ conversation, revision, onClose }: {
  conversation: Conversation
  revision: number
  onClose: () => void
}) {
  const [selected, setSelected] = useState(new Set<string>())
  const [page, setPage] = useState(1)
  const [preview, setPreview] = useState(false)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<{ error: boolean; text: string }>()
  const messages = conversation.messages.filter((item) => item.status !== 'streaming' && item.status !== 'queued')
  const chosen = messages.filter((item) => selected.has(item.id))
  const visiblePage = Math.min(page, Math.max(1, Math.ceil(messages.length / PAGE_SIZE)))
  const visible = preview ? chosen : messages.slice((visiblePage - 1) * PAGE_SIZE, visiblePage * PAGE_SIZE)

  async function save() {
    if (saving || !chosen.length) return
    setSaving(true)
    setStatus(undefined)
    try {
      const path = await window.astraDesktop.exportMessageSelection(revision, conversation.id, chosen.map((item) => item.id))
      setStatus({ error: false, text: path ? ui`已导出到 ${path}` : ui("已取消保存") })
    } catch (cause) {
      setStatus({ error: true, text: productText(cause instanceof Error ? cause.message : String(cause)) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open title={preview ? ui("预览导出的消息") : ui("选择要导出的消息")}
      className="selection-export" onCancel={onClose} width={680}
      footer={[
        <Button key="back" disabled={saving} onClick={() => preview ? setPreview(false) : onClose()}>{preview ? ui("返回选择") : ui("取消")}</Button>,
        <Button key="next" type="primary" loading={saving} disabled={!chosen.length}
          onClick={() => preview ? void save() : setPreview(true)}>
          {preview ? ui("保存到本地") : ui`预览（${chosen.length} 条）`}
        </Button>,
      ]}>
      {status && <Alert type={status.error ? 'error' : 'info'} showIcon title={status.text} />}
      <div className="selection-export-messages">
        {visible.map((item) => {
          const prefix = ui`${roleLabel(item.role)} · ${new Date(item.createdAt).toLocaleString()}`
          return (
            <div className="selection-export-message" key={item.id}>
              {preview ? <strong>{prefix}</strong> : (
                <Checkbox checked={selected.has(item.id)} onChange={({ target }) => setSelected((current) => {
                  const updated = new Set(current)
                  if (target.checked) updated.add(item.id)
                  else updated.delete(item.id)
                  return updated
                })}>{prefix}</Checkbox>
              )}
              {item.text && <p>{preview ? item.text : item.text.slice(0, 280)}</p>}
              {Boolean(item.attachments?.length) && <small>{item.attachments?.map((file) => file.name).join(' · ')}</small>}
            </div>
          )
        })}
      </div>
      {!preview && messages.length > PAGE_SIZE && (
        <Pagination current={visiblePage} pageSize={PAGE_SIZE} total={messages.length} onChange={setPage} showSizeChanger={false} />
      )}
    </Modal>
  )
}
