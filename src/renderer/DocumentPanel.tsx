import { useEffect, useMemo, useState } from 'react'
import { ui } from '@shared/ui-language'
import { Button, Tooltip } from 'antd'
import { CloseOutlined, DownloadOutlined, FileTextOutlined } from '@ant-design/icons'
import FileViewer from '@file-viewer/react'
import officeRenderers from '@file-viewer/preset-office'
import liteRenderers from '@file-viewer/preset-lite'
import type { DocumentPreview } from '@shared/types'
import { MarkdownContent } from './MarkdownContent'
import { LegacyPptViewer } from './LegacyPptViewer'
import type { LinkAction, LinkActionContext } from './links'

const viewerOptions = {
  renderers: [...officeRenderers.renderers, ...liteRenderers.renderers],
  rendererMode: 'replace' as const,
  theme: 'light' as const,
  styleIsolation: 'shadow' as const,
  toolbar: { position: 'bottom-right' as const },
  search: { enabled: true },
  pdf: { toolbar: true },
}

function decodePreviewBuffer(dataUrl?: string): ArrayBuffer | null {
  if (!dataUrl) return null
  const separator = dataUrl.indexOf(',')
  if (separator < 0) return null
  try {
    const binary = atob(dataUrl.slice(separator + 1))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes.buffer
  } catch {
    return null
  }
}

export function DocumentPanel({
  document,
  loading,
  error,
  onClose,
  onOpenLink,
  onLinkAction,
}: {
  document: DocumentPreview | null
  loading: boolean
  error: string
  onClose: () => void
  onOpenLink: (href: string) => void
  onLinkAction: (action: LinkAction, context: LinkActionContext) => void
}) {
  const [viewMode, setViewMode] = useState<'rendered' | 'source'>('rendered')
  const viewerBuffer = useMemo(
    () => document?.kind === 'viewer' ? decodePreviewBuffer(document.dataUrl) : null,
    [document?.kind, document?.dataUrl],
  )
  const viewerFile = useMemo(() => {
    if (document?.kind !== 'viewer' || !viewerBuffer) return null
    return new File([viewerBuffer], document.name, { type: document.mimeType })
  }, [document?.kind, document?.name, document?.mimeType, viewerBuffer])
  const legacyPpt = document?.kind === 'viewer' && /\.ppt$/i.test(document.name)
  const latexPdfFile = useMemo(() => {
    if (document?.kind !== 'latex') return null
    const buffer = decodePreviewBuffer(document.pdfDataUrl)
    return buffer ? new File([buffer], document.name.replace(/\.tex$/i, '.pdf'), { type: 'application/pdf' }) : null
  }, [document?.kind, document?.name, document?.pdfDataUrl])
  useEffect(() => setViewMode('rendered'), [document?.path])
  const directory = document?.path.replace(/[^/]+$/, '') || ''
  return (
    <section className="browser-panel document-panel" aria-label={ui("文档预览")}>
      <div className="browser-toolbar">
        <FileTextOutlined className="document-icon" />
        <div className="document-heading">
          <strong title={document?.name}>{document?.name || ui("文档预览")}</strong>
          <span title={document?.path}>{document?.path || ''}</span>
        </div>
        {document && <Tooltip title={ui("另存为")}><Button type="text" size="small" icon={<DownloadOutlined />} aria-label={ui("另存为")} onClick={() => onLinkAction('save-as', { href: document.path, filePath: document.path })} /></Tooltip>}
        <Tooltip title={ui("关闭文档预览")}>
          <Button type="text" size="small" icon={<CloseOutlined />} aria-label={ui("关闭文档预览")} onClick={onClose} />
        </Tooltip>
      </div>
      {error && <div className="browser-error" role="alert">{error}</div>}
      {loading ? (
        <div className="document-status" role="status">{ui("正在加载文档…")}</div>
      ) : document?.kind === 'markdown' ? (
        <>
          <div className="document-html-toolbar" role="group" aria-label={ui("Markdown 预览模式")}>
            <Button type={viewMode === 'rendered' ? 'default' : 'text'} size="small" onClick={() => setViewMode('rendered')}>{ui("渲染预览")}</Button>
            <Button type={viewMode === 'source' ? 'default' : 'text'} size="small" onClick={() => setViewMode('source')}>{ui("查看源码")}</Button>
          </div>
          {viewMode === 'rendered' ? (
            <div className="document-scroll">
              <MarkdownContent content={document.content} onOpenLink={(href) => onOpenLink(href)} baseDirectory={directory} onLinkAction={onLinkAction} />
            </div>
          ) : (
            <pre className="document-scroll document-text">{document.content}</pre>
          )}
        </>
      ) : document?.kind === 'html' ? (
        <>
          <div className="document-html-toolbar" role="group" aria-label={ui("HTML 预览模式")}>
            <Button type={viewMode === 'rendered' ? 'default' : 'text'} size="small" onClick={() => setViewMode('rendered')}>{ui("渲染预览")}</Button>
            <Button type={viewMode === 'source' ? 'default' : 'text'} size="small" onClick={() => setViewMode('source')}>{ui("查看源码")}</Button>
            <span>{ui("脚本已禁用")}</span>
          </div>
          {viewMode === 'rendered' ? (
            <iframe className="document-html-frame" title={document.name} sandbox="" srcDoc={document.content} />
          ) : (
            <pre className="document-scroll document-text">{document.content}</pre>
          )}
        </>
      ) : document?.kind === 'latex' ? (
        <>
          <div className="document-html-toolbar" role="group" aria-label={ui("LaTeX 预览模式")}>
            <Button type={viewMode === 'rendered' && latexPdfFile ? 'default' : 'text'} size="small" disabled={!latexPdfFile} onClick={() => setViewMode('rendered')}>{ui("PDF 预览")}</Button>
            <Button type={viewMode === 'source' || !latexPdfFile ? 'default' : 'text'} size="small" onClick={() => setViewMode('source')}>{ui("查看源码")}</Button>
            {document.pdfStale && latexPdfFile && <span>{ui("最后一次成功 PDF")}</span>}
          </div>
          {document.compileError && <div className="browser-error latex-compile-error" role="alert">{document.compileError}</div>}
          {viewMode === 'rendered' && latexPdfFile ? (
            <FileViewer key={`${document.path}:${document.pdfStale ? 'stale' : 'current'}:${document.pdfDataUrl?.length || 0}`} className="document-file-viewer" file={latexPdfFile} options={viewerOptions} />
          ) : (
            <pre className="document-scroll document-text">{document.content}</pre>
          )}
        </>
      ) : document?.kind === 'viewer' ? (
        viewerBuffer && legacyPpt ? (
          <LegacyPptViewer key={document.path} data={viewerBuffer} />
        ) : viewerFile ? (
          <FileViewer key={document.path} className="document-file-viewer" file={viewerFile} options={viewerOptions} />
        ) : (
          <div className="browser-error" role="alert">{ui("附件内容不可用，请下载后查看。")}</div>
        )
      ) : document ? (
        <pre className="document-scroll document-text">{document.content}</pre>
      ) : (
        <div className="document-status">{ui("请选择要预览的文档。")}</div>
      )}
      {document && <div className="document-caption">{ui("当前工作区文档")}{directory ? <span title={directory}> · {directory}</span> : null}</div>}
    </section>
  )
}
