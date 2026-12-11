import { useMemo, useState } from 'react'
import { Alert, Button, Drawer, Empty, Image } from 'antd'
import { FileTextOutlined } from '@ant-design/icons'
import { formatFileSize } from '@shared/files'
import type { Conversation } from '@shared/types'
import { productText, ui } from '@shared/ui-language'

export function ConversationArtifacts({ conversation, onClose, onReveal }: {
  conversation: Conversation
  onClose: () => void
  onReveal: (messageId: string) => void
}) {
  const [failure, setFailure] = useState('')
  const artifacts = useMemo(() => [...conversation.messages].reverse().flatMap((message) => {
    if (message.role !== 'assistant') return []
    const seen = new Set<string>()
    return (message.attachments ?? []).flatMap((file) => {
      if (seen.has(file.id)) return []
      seen.add(file.id)
      return [{ file, messageId: message.id, createdAt: message.createdAt }]
    })
  }), [conversation.messages])

  return (
    <Drawer open title={ui("会话成果")} onClose={onClose} size={440} className="conversation-artifacts-drawer">
      {failure && <Alert type="error" title={productText(failure)} showIcon closable={{ onClose: () => setFailure('') }} />}
      {artifacts.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("此会话还没有已发布的成果。")} />
      ) : (
        <ul className="conversation-artifacts-list">
          {artifacts.map(({ file, messageId, createdAt }) => (
            <li key={`${messageId}:${file.id}`} className="conversation-artifact">
              {file.url && file.kind === 'image' ? (
                <Image src={file.url} alt={file.name} width={56} height={56} className="conversation-artifact-thumbnail"
                  onError={() => setFailure(ui`无法读取成果 ${file.name}，可以回到来源消息。`)} />
              ) : <FileTextOutlined aria-hidden="true" />}
              <div className="conversation-artifact-details">
                <strong>{file.name}</strong>
                <span>{formatFileSize(file.size)} · {new Date(createdAt).toLocaleString()}</span>
                <div className="conversation-artifact-actions">
                  <Button size="small" onClick={() => {
                    setFailure('')
                    void window.astraDesktop.openAttachment(file.path).catch(() => {
                      setFailure(ui`无法读取成果 ${file.name}，可以回到来源消息。`)
                    })
                  }}>{ui("打开附件")}</Button>
                  <Button size="small" type="link" onClick={() => onReveal(messageId)}>{ui("跳到来源消息")}</Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Drawer>
  )
}
