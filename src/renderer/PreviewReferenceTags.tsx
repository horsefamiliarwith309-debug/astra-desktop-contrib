import { Button, Tooltip } from 'antd'
import { CloseOutlined, FileTextOutlined } from '@ant-design/icons'
import type { ComposerPreviewReference } from '@shared/types'
import { ui } from '@shared/ui-language'

export function PreviewReferenceTags({ references, onReveal, onRemove }: {
  references: ComposerPreviewReference[]
  onReveal: (reference: ComposerPreviewReference) => void
  onRemove: (id: string) => void
}) {
  if (references.length === 0) return null
  return (
    <div className="composer-preview-references" aria-label={ui('附件选区引用')}>
      {references.map((reference) => {
        const detail = reference.kind === 'text' ? reference.text : reference.file.name
        return (
          <div className="composer-preview-reference" key={reference.id} data-preview-reference={reference.id} data-kind={reference.kind}>
            <Tooltip title={<span>{reference.path}<br />{detail.slice(0, 280)}</span>}>
              <Button
                type="text"
                size="small"
                className="composer-preview-reference-source"
                aria-label={ui`定位附件引用 ${reference.name}`}
                onClick={() => onReveal(reference)}
              >
                {reference.kind === 'image'
                  ? <img src={reference.file.dataUrl} alt="" />
                  : <FileTextOutlined />}
                <span>
                  <strong>{reference.name}</strong>
                  <small>{detail}</small>
                </span>
              </Button>
            </Tooltip>
            <Button
              type="text"
              size="small"
              icon={<CloseOutlined />}
              aria-label={ui`移除附件引用 ${reference.name}`}
              onClick={() => onRemove(reference.id)}
            />
          </div>
        )
      })}
    </div>
  )
}
