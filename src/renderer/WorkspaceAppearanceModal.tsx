import { ui } from '@shared/ui-language'
import { useEffect, useState } from 'react'
import { Button, Input, Modal, Radio, Tooltip } from 'antd'
import type { Workspace, WorkspaceColor, WorkspaceMetadataPatch, WorkspaceShape } from '@shared/types'
import { WORKSPACE_COLORS, WORKSPACE_EMOJIS, WORKSPACE_SHAPES } from '@shared/types'
import { WorkspaceIcon } from './WorkspaceIcon'

const colorLabels: Record<WorkspaceColor, string> = {
  get terracotta() { return ui("陶土色") },
  get blue() { return ui("蓝色") },
  get green() { return ui("绿色") },
  get gold() { return ui("金色") },
  get purple() { return ui("紫色") },
  get cyan() { return ui("青色") },
  get pink() { return ui("粉色") },
  get slate() { return ui("石板色") },
}

const shapeLabels: Record<WorkspaceShape, string> = {
  get rounded() { return ui("圆角") },
  get circle() { return ui("圆形") },
  get square() { return ui("方形") },
  get diamond() { return ui("菱形") },
}

type WorkspaceAppearanceModalProps = {
  workspace: Workspace | null
  busy: boolean
  onCancel: () => void
  onSave: (patch: WorkspaceMetadataPatch) => void
}

export function WorkspaceAppearanceModal({ workspace, busy, onCancel, onSave }: WorkspaceAppearanceModalProps) {
  const [emoji, setEmoji] = useState('')
  const [color, setColor] = useState<WorkspaceColor>('terracotta')
  const [shape, setShape] = useState<WorkspaceShape>('rounded')

  useEffect(() => {
    if (!workspace) return
    setEmoji(workspace.emoji || '')
    setColor(workspace.color || 'terracotta')
    setShape(workspace.shape || 'rounded')
  }, [workspace?.id])

  const preview = workspace ? { ...workspace, emoji: emoji || undefined, color, shape } : null
  return (
    <Modal
      title={ui`设置外观 · ${workspace?.name || ui("工作区")}`}
      open={Boolean(workspace)}
      onCancel={() => !busy && onCancel()}
      onOk={() => onSave({ emoji: emoji || null, color, shape })}
      okText={ui("保存")}
      cancelText={ui("取消")}
      confirmLoading={busy}
      width={460}
      wrapClassName="workspace-appearance-modal"
      destroyOnHidden
    >
      {preview && (
        <div className="workspace-appearance-layout">
          <div className="workspace-appearance-preview">
            <WorkspaceIcon workspace={preview} size="preview" />
            <strong>{preview.name}</strong>
            <Tooltip title={preview.path}><span className="workspace-appearance-path">{preview.path}</span></Tooltip>
          </div>
          <div className="workspace-appearance-field">
            <label htmlFor="workspace-emoji">{ui("表情")}</label>
            <Input
              id="workspace-emoji"
              aria-label={ui("工作区表情")}
              value={emoji}
              onChange={(event) => setEmoji(event.target.value)}
              placeholder={ui("输入一个表情")}
              maxLength={32}
              allowClear
            />
            <div className="workspace-emoji-grid" aria-label={ui("常用表情")}>
              {WORKSPACE_EMOJIS.map((candidate) => (
                <Button
                  key={candidate}
                  type="text"
                  aria-label={ui`使用表情 ${candidate}`}
                  aria-pressed={emoji === candidate}
                  className={emoji === candidate ? 'selected' : ''}
                  onClick={() => setEmoji(candidate)}
                >
                  {candidate}
                </Button>
              ))}
            </div>
          </div>
          <div className="workspace-appearance-field">
            <label>{ui("形状")}</label>
            <Radio.Group
              aria-label={ui("工作区形状")}
              optionType="button"
              buttonStyle="outline"
              value={shape}
              onChange={(event) => setShape(event.target.value as WorkspaceShape)}
              options={WORKSPACE_SHAPES.map((candidate) => ({ value: candidate, label: shapeLabels[candidate] }))}
              className="workspace-shape-options"
            />
          </div>
          <div className="workspace-appearance-field">
            <label>{ui("颜色")}</label>
            <div className="workspace-color-options" aria-label={ui("工作区颜色")}>
              {WORKSPACE_COLORS.map((candidate) => (
                <Tooltip key={candidate} title={colorLabels[candidate]}>
                  <Button
                    shape="circle"
                    aria-label={ui`使用颜色${colorLabels[candidate]}`}
                    aria-pressed={color === candidate}
                    className={`workspace-color-swatch workspace-color-${candidate} ${color === candidate ? 'selected' : ''}`}
                    onClick={() => setColor(candidate)}
                  />
                </Tooltip>
              ))}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
