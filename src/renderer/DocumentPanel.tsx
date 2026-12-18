import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { ui } from '@shared/ui-language'
import { Button, Tooltip } from 'antd'
import { CloseOutlined, DownloadOutlined, FileTextOutlined } from '@ant-design/icons'
import FileViewer from '@file-viewer/react'
import officeRenderers from '@file-viewer/preset-office'
import liteRenderers from '@file-viewer/preset-lite'
import type { ComposerPreviewReference, DocumentPreview } from '@shared/types'
import { MarkdownContent } from './MarkdownContent'
import { LegacyPptViewer } from './LegacyPptViewer'
import { ReplyQuote, restoreTextSelection } from './ReplyQuote'
import { ImageRegionQuoteModal } from './ImageRegionQuoteModal'
import type { NormalizedRectangle } from './image-annotation'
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

const DEFAULT_PANEL_WIDTH = 620
const MIN_PANEL_WIDTH = 360
const MIN_CONVERSATION_WIDTH = 320
const PANEL_RESIZE_STEP = 16

function panelWidthBounds(viewportWidth: number): { min: number; max: number } {
  const min = Math.min(MIN_PANEL_WIDTH, viewportWidth)
  return { min, max: Math.max(min, viewportWidth - MIN_CONVERSATION_WIDTH) }
}

function clampPanelWidth(width: number, viewportWidth: number): number {
  const { min, max } = panelWidthBounds(viewportWidth)
  return Math.round(Math.min(max, Math.max(min, width)))
}

function availablePanelWidth(): number {
  return document.querySelector<HTMLElement>('.main-panel')?.clientWidth || window.innerWidth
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
  onQuote,
  revealReference,
  onRevealComplete,
}: {
  document: DocumentPreview | null
  loading: boolean
  error: string
  onClose: () => void
  onOpenLink: (href: string) => void
  onLinkAction: (action: LinkAction, context: LinkActionContext) => void
  onQuote?: (reference: ComposerPreviewReference) => boolean
  revealReference?: ComposerPreviewReference | null
  onRevealComplete?: (restored: boolean) => void
}) {
  const [viewMode, setViewMode] = useState<'rendered' | 'source'>('rendered')
  const [imageQuoteOpen, setImageQuoteOpen] = useState(false)
  const [imageQuoteSelection, setImageQuoteSelection] = useState<NormalizedRectangle | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)
  const [panelWidth, setPanelWidth] = useState(() => clampPanelWidth(DEFAULT_PANEL_WIDTH, availablePanelWidth()))
  const resizeRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)
  const panelBounds = panelWidthBounds(availablePanelWidth())
  const effectivePanelWidth = clampPanelWidth(panelWidth, availablePanelWidth())
  const panelStyle = { '--document-panel-width': `${effectivePanelWidth}px` } as CSSProperties
  useEffect(() => {
    const handleResize = () => setPanelWidth((current) => clampPanelWidth(current, availablePanelWidth()))
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || availablePanelWidth() <= 600) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: panelWidth }
  }
  const resize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setPanelWidth(clampPanelWidth(drag.startWidth + drag.startX - event.clientX, availablePanelWidth()))
  }
  const stopResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (resizeRef.current?.pointerId !== event.pointerId) return
    resizeRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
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
  useEffect(() => {
    setViewMode('rendered')
    setImageQuoteOpen(false)
    setImageQuoteSelection(null)
  }, [document?.path])
  useEffect(() => {
    if (!revealReference || loading || revealReference.path !== document?.path) return
    if (revealReference.kind === 'image') {
      setImageQuoteSelection(revealReference.region)
      setImageQuoteOpen(true)
      onRevealComplete?.(true)
      return
    }
    if (revealReference.viewMode) setViewMode(revealReference.viewMode)
    let active = true
    let attempts = 0
    let timer: number | undefined
    let firstFrame: number | undefined
    let secondFrame: number | undefined
    const restore = () => {
      if (!active) return
      const content = panelRef.current?.querySelector<HTMLElement>('.reply-quote-content') || null
      if (restoreTextSelection(content, revealReference.text)) {
        onRevealComplete?.(true)
        return
      }
      attempts += 1
      if (attempts >= 50) {
        onRevealComplete?.(false)
        return
      }
      timer = window.setTimeout(restore, 100)
    }
    firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(restore)
    })
    return () => {
      active = false
      if (timer !== undefined) window.clearTimeout(timer)
      if (firstFrame !== undefined) window.cancelAnimationFrame(firstFrame)
      if (secondFrame !== undefined) window.cancelAnimationFrame(secondFrame)
    }
  }, [document?.path, loading, onRevealComplete, revealReference])
  const quoteText = document && onQuote
    ? (text: string) => onQuote({ id: crypto.randomUUID(), kind: 'text', path: document.path, name: document.name, text, viewMode })
    : undefined
  const handleOpenLink = useCallback((href: string) => onOpenLink(href), [onOpenLink])
  const imageFile = document?.kind === 'viewer' && document.mimeType?.startsWith('image/') && document.dataUrl
    ? { name: document.name, mimeType: document.mimeType, size: viewerBuffer?.byteLength || 0, dataUrl: document.dataUrl }
    : null
  const directory = document?.path.replace(/[^/]+$/, '') || ''
  return (
    <section ref={panelRef} className="browser-panel document-panel" aria-label={ui("文档预览")} style={panelStyle}>
      <div
        className="document-resize-handle"
        role="separator"
        aria-label={ui("调整文档预览宽度")}
        aria-orientation="vertical"
        aria-valuemin={panelBounds.min}
        aria-valuemax={panelBounds.max}
        aria-valuenow={effectivePanelWidth}
        tabIndex={0}
        onPointerDown={startResize}
        onPointerMove={resize}
        onPointerUp={stopResize}
        onPointerCancel={stopResize}
        onLostPointerCapture={() => { resizeRef.current = null }}
        onKeyDown={(event) => {
          let nextWidth: number | undefined
          if (event.key === 'ArrowLeft') nextWidth = panelWidth + PANEL_RESIZE_STEP
          else if (event.key === 'ArrowRight') nextWidth = panelWidth - PANEL_RESIZE_STEP
          else if (event.key === 'Home') nextWidth = panelBounds.min
          else if (event.key === 'End') nextWidth = panelBounds.max
          if (nextWidth === undefined) return
          event.preventDefault()
          setPanelWidth(clampPanelWidth(nextWidth, availablePanelWidth()))
        }}
      />
      <div className="browser-toolbar">
        <FileTextOutlined className="document-icon" />
        <div className="document-heading">
          <strong title={document?.name}>{document?.name || ui("文档预览")}</strong>
          <span title={document?.path}>{document?.path || ''}</span>
        </div>
        {document && <Tooltip title={ui("另存为")}><Button type="text" size="small" icon={<DownloadOutlined />} aria-label={ui("另存为")} onClick={() => onLinkAction('save-as', { href: document.path, filePath: document.path, fileName: document.name })} /></Tooltip>}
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
          <ReplyQuote className="document-text-quote" onQuote={quoteText} actionLabel={ui("问问 Astra")}>
            {viewMode === 'rendered' ? (
              <div className="document-scroll">
                <MarkdownContent content={document.content} onOpenLink={handleOpenLink} baseDirectory={directory} onLinkAction={onLinkAction} />
              </div>
            ) : (
              <pre className="document-scroll document-text">{document.content}</pre>
            )}
          </ReplyQuote>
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
            <ReplyQuote className="document-text-quote" onQuote={quoteText} actionLabel={ui("问问 Astra")}>
              <pre className="document-scroll document-text">{document.content}</pre>
            </ReplyQuote>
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
            <ReplyQuote className="document-viewer-quote" onQuote={quoteText} actionLabel={ui("问问 Astra")}>
              <FileViewer key={`${document.path}:${document.pdfStale ? 'stale' : 'current'}:${document.pdfDataUrl?.length || 0}`} className="document-file-viewer" file={latexPdfFile} options={viewerOptions} />
            </ReplyQuote>
          ) : (
            <ReplyQuote className="document-text-quote" onQuote={quoteText} actionLabel={ui("问问 Astra")}>
              <pre className="document-scroll document-text">{document.content}</pre>
            </ReplyQuote>
          )}
        </>
      ) : document?.kind === 'viewer' ? (
        <>
          {imageFile && onQuote && (
            <div className="document-html-toolbar" role="group" aria-label={ui("图片预览操作")}>
              <Button size="small" onClick={() => { setImageQuoteSelection(null); setImageQuoteOpen(true) }}>{ui("框选追问")}</Button>
            </div>
          )}
          {viewerBuffer && legacyPpt ? (
            <LegacyPptViewer key={document.path} data={viewerBuffer} />
          ) : viewerFile ? (
            imageFile ? (
              <FileViewer key={document.path} className="document-file-viewer" file={viewerFile} options={viewerOptions} />
            ) : (
              <ReplyQuote className="document-viewer-quote" onQuote={quoteText} actionLabel={ui("问问 Astra")}>
                <FileViewer key={document.path} className="document-file-viewer" file={viewerFile} options={viewerOptions} />
              </ReplyQuote>
            )
          ) : (
            <div className="browser-error" role="alert">{ui("附件内容不可用，请下载后查看。")}</div>
          )}
        </>
      ) : document ? (
        <ReplyQuote className="document-text-quote" onQuote={quoteText} actionLabel={ui("问问 Astra")}>
          <pre className="document-scroll document-text">{document.content}</pre>
        </ReplyQuote>
      ) : (
        <div className="document-status">{ui("请选择要预览的文档。")}</div>
      )}
      {imageQuoteOpen && imageFile && document && onQuote && (
        <ImageRegionQuoteModal
          file={imageFile}
          initialSelection={imageQuoteSelection ?? undefined}
          onCancel={() => { setImageQuoteOpen(false); setImageQuoteSelection(null) }}
          onConfirm={(file, region) => {
            const accepted = onQuote({ id: crypto.randomUUID(), kind: 'image', path: document.path, name: document.name, file, region })
            if (accepted) setImageQuoteOpen(false)
            return accepted
          }}
        />
      )}
      {document && <div className="document-caption">{ui("当前工作区文档")}{directory ? <span title={directory}> · {directory}</span> : null}</div>}
    </section>
  )
}
