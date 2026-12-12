import { useEffect, useState } from 'react'
import { Alert, Button, Modal, Spin } from 'antd'
import type { ConversationArtifactPreview, ConversationArtifactResult } from '@shared/types'
import { ui } from '@shared/ui-language'

export function ArtifactSearchPreview({ revision, item, onClose, onReveal }: {
  revision: number
  item: ConversationArtifactResult
  onClose: () => void
  onReveal: () => void
}) {
  const [preview, setPreview] = useState<ConversationArtifactPreview>()
  const [failed, setFailed] = useState(false)
  const [opening, setOpening] = useState(false)

  useEffect(() => {
    let active = true
    void window.astraDesktop.previewConversationArtifact(revision, item).then((result) => {
      if (active) setPreview(result)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [revision, item])

  return (
    <Modal open title={item.name} onCancel={onClose} width={680} className="artifact-search-preview"
      footer={[
        <Button key="reveal" onClick={onReveal}>{ui("跳到来源消息")}</Button>,
        <Button key="open" type="primary" disabled={!preview} loading={opening} onClick={() => {
          setOpening(true)
          void window.astraDesktop.openConversationArtifact(revision, item).catch(() => setFailed(true)).finally(() => setOpening(false))
        }}>{ui("打开附件")}</Button>,
      ]}>
      <p className="artifact-search-source">{item.workspaceName} · {item.conversationTitle}</p>
      {failed && <Alert type="error" title={ui("成果文件已不可用。")} showIcon />}
      {preview?.kind === 'image' && <img src={preview.url} alt={item.name} onError={() => setFailed(true)} />}
      {preview?.kind === 'text' && <pre className="artifact-search-text">{preview.content}</pre>}
      {preview?.kind === 'external' && <p>{ui("此成果可用系统应用打开。")}</p>}
      {!preview && !failed && <Spin aria-label={ui("正在加载文档…")} />}
    </Modal>
  )
}
