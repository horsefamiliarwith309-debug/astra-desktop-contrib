import { useMemo, useState } from 'react'
import { Button, Input } from 'antd'
import { ui } from '@shared/ui-language'
import { diffLineKind } from './code-block-utils'
import { diffCommentContext, indexDiff } from './diff-comments'
import { CodeBlock } from './CodeBlock'

export function DiffCommentEditor({ patch, path, sourceMessageId, onDraft }: {
  patch: string
  path?: string
  sourceMessageId: string
  onDraft?: (text: string) => void
}) {
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const [reason, setReason] = useState('')
  const lines = useMemo(() => reviewing ? indexDiff(patch, path) : [], [patch, path, reviewing])
  const selectionContext = selection ? diffCommentContext(lines, selection.start, selection.end) : null

  if (!reviewing) {
    return <>
      {onDraft && patch && <Button className="diff-comment-toggle" onClick={() => setReviewing(true)}>{ui("选择 Diff 行添加批注")}</Button>}
      <CodeBlock code={patch || ui("没有可显示的 Diff。")} language={patch ? 'diff' : ''} className="change-review-diff" />
    </>
  }

  return (
    <div className="diff-comment-editor">
      <p>{ui("点击一行，按住 Shift 再点一行可选择一段。")}</p>
      <div className="diff-comment-lines" aria-label={ui("可批注的 Diff 行")}>
        {lines.map((line, index) => {
          const selectable = line.file && (line.oldLine !== undefined || line.newLine !== undefined)
          const selected = selection && index >= Math.min(selection.start, selection.end) && index <= Math.max(selection.start, selection.end)
          const className = `diff-line diff-${diffLineKind(line.text)}`
          return selectable ? (
            <button key={index} type="button" className={className} aria-pressed={Boolean(selected)}
              onClick={(event) => setSelection((current) => event.shiftKey && current ? { start: current.start, end: index } : { start: index, end: index })}>
              <span>{line.oldLine ?? ' '}</span><span>{line.newLine ?? ' '}</span><code>{line.text || ' '}</code>
            </button>
          ) : <pre className={className} key={index}>{line.text || ' '}</pre>
        })}
      </div>
      {selection && !selectionContext && <p role="status">{ui("请选择同一段 Diff 中较短的连续行。")}</p>}
      {selectionContext && (
        <label className="diff-comment-label">
          <span>{ui("批注")}</span>
          <Input.TextArea value={reason} rows={3} maxLength={4000} onChange={(event) => setReason(event.target.value)} />
        </label>
      )}
      <div className="diff-comment-actions">
        <Button onClick={() => { setReviewing(false); setSelection(null) }}>{ui("返回预览")}</Button>
        <Button type="primary" disabled={!selectionContext || !reason.trim()} onClick={() => {
          if (!selectionContext) return
          const { file, oldLines, newLines, snippet } = selectionContext
          const range = [oldLines && ui`旧行 ${oldLines}`, newLines && ui`新行 ${newLines}`].filter(Boolean).join(' · ')
          const context = ui`请处理这条 Diff 批注。\n文件：${file}\n位置：${range}\n\n${reason.trim()}\n\n原始 Diff 片段：\n${snippet}`
          onDraft?.(`${context}\n\n[Diff ref: ${sourceMessageId}]`)
        }}>{ui("加入草稿")}</Button>
      </div>
    </div>
  )
}
