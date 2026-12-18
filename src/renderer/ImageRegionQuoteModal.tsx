import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Button, Modal } from 'antd'
import { CheckOutlined, DeleteOutlined } from '@ant-design/icons'
import { ui } from '@shared/ui-language'
import { MAX_IMAGE_BYTES } from '@shared/constants'
import type { FileAttachmentInput } from '@shared/types'
import {
  hasRectangleArea,
  normalizedImagePoint,
  rectangleFromPoints,
  rectanglePixels,
  regionFileName,
  type NormalizedPoint,
  type NormalizedRectangle,
} from './image-annotation'

function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error || new Error('Unable to read image'))
    reader.readAsDataURL(blob)
  })
}

export function ImageRegionQuoteModal({ file, onCancel, onConfirm, initialSelection }: {
  file: FileAttachmentInput
  onCancel: () => void
  onConfirm: (file: FileAttachmentInput, region: NormalizedRectangle) => boolean
  initialSelection?: NormalizedRectangle
}) {
  const imageRef = useRef<HTMLImageElement | null>(null)
  const dragStart = useRef<NormalizedPoint | null>(null)
  const [open, setOpen] = useState(true)
  const [transitionReady, setTransitionReady] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [selection, setSelection] = useState<NormalizedRectangle | null>(initialSelection ?? null)
  const [draft, setDraft] = useState<NormalizedRectangle | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const image = new Image()
    image.onload = () => {
      if (!active) return
      imageRef.current = image
      setStatus('ready')
    }
    image.onerror = () => {
      if (!active) return
      setStatus('error')
      setError(ui('无法加载图片，请重试。'))
    }
    image.src = file.dataUrl
    return () => {
      active = false
      image.onload = null
      image.onerror = null
    }
  }, [file.dataUrl])

  const point = (event: PointerEvent<SVGSVGElement>) => normalizedImagePoint(
    event.clientX,
    event.clientY,
    event.currentTarget.getBoundingClientRect(),
  )

  const finishRectangle = (event: PointerEvent<SVGSVGElement>) => {
    const start = dragStart.current
    if (!start) return
    dragStart.current = null
    setDraft(null)
    const rectangle = rectangleFromPoints(start, point(event))
    if (hasRectangleArea(rectangle)) setSelection(rectangle)
  }

  const confirm = async () => {
    const image = imageRef.current
    if (!image || !selection || saving) return
    setSaving(true)
    setError('')
    try {
      const rectangle = rectanglePixels(selection, image.naturalWidth, image.naturalHeight)
      const left = Math.max(0, Math.floor(rectangle.x))
      const top = Math.max(0, Math.floor(rectangle.y))
      const right = Math.min(image.naturalWidth, Math.ceil(rectangle.x + rectangle.width))
      const bottom = Math.min(image.naturalHeight, Math.ceil(rectangle.y + rectangle.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, right - left)
      canvas.height = Math.max(1, bottom - top)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Canvas is unavailable')
      context.drawImage(image, left, top, right - left, bottom - top, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Unable to encode image')), 'image/png')
      })
      if (blob.size > MAX_IMAGE_BYTES) throw new Error(ui('单张图片不能超过 5 MB。'))
      const accepted = onConfirm({ name: regionFileName(file.name), mimeType: 'image/png', size: blob.size, dataUrl: await blobDataUrl(blob) }, selection)
      if (!accepted) {
        setSaving(false)
        return
      }
      setOpen(false)
    } catch (cause) {
      setSaving(false)
      setError(cause instanceof Error && cause.message === ui('单张图片不能超过 5 MB。')
        ? cause.message
        : ui('生成图片选区失败，请重试。'))
    }
  }

  const imageWidth = imageRef.current?.naturalWidth || 0
  const imageHeight = imageRef.current?.naturalHeight || 0
  const visible = draft || selection
  const rectangle = visible ? rectanglePixels(visible, imageWidth, imageHeight) : null
  const strokeWidth = Math.max(3, Math.round(Math.max(imageWidth, imageHeight) / 360))

  return (
    <Modal
      open={open}
      centered
      width={960}
      className="image-annotation-modal image-region-quote-modal"
      title={ui('框选追问')}
      destroyOnHidden
      afterClose={onCancel}
      afterOpenChange={setTransitionReady}
      closable={!saving}
      keyboard={!saving}
      mask={{ closable: false }}
      onCancel={() => { if (!saving) setOpen(false) }}
      footer={(
        <div className="image-annotation-footer">
          <div className="image-annotation-tools">
            <Button icon={<DeleteOutlined />} disabled={saving || !selection} onClick={() => setSelection(null)}>{ui('清除')}</Button>
          </div>
          <div className="image-annotation-actions">
            <Button disabled={saving} onClick={() => setOpen(false)}>{ui('取消')}</Button>
            <Button type="primary" icon={<CheckOutlined />} loading={saving} disabled={!selection} onClick={() => void confirm()}>{ui('引用选区')}</Button>
          </div>
        </div>
      )}
    >
      <div className="image-annotation-stage">
        {status === 'loading' && <span role="status">{ui('正在加载图片')}</span>}
        {status === 'error' && <span role="alert">{error}</span>}
        {status === 'ready' && (
          <svg
            className="image-annotation-canvas is-editing"
            width={imageWidth}
            height={imageHeight}
            viewBox={`0 0 ${imageWidth} ${imageHeight}`}
            role="img"
            aria-label={file.name}
            data-region-selected={Boolean(selection)}
            data-ready={transitionReady}
            onPointerDown={(event) => {
              if (!transitionReady || saving || event.button !== 0) return
              event.preventDefault()
              event.currentTarget.setPointerCapture(event.pointerId)
              const start = point(event)
              dragStart.current = start
              setSelection(null)
              setDraft(rectangleFromPoints(start, start))
            }}
            onPointerMove={(event) => {
              if (dragStart.current) setDraft(rectangleFromPoints(dragStart.current, point(event)))
            }}
            onPointerUp={finishRectangle}
            onPointerCancel={() => { dragStart.current = null; setDraft(null) }}
          >
            <image href={file.dataUrl} width={imageWidth} height={imageHeight} pointerEvents="none" />
            {rectangle && <rect {...rectangle} fill="none" stroke="var(--color-danger)" strokeWidth={strokeWidth} strokeLinejoin="round" pointerEvents="none" />}
          </svg>
        )}
      </div>
      <p className="image-annotation-hint">{ui('拖拽框选要追问的图片区域')}</p>
      {error && status !== 'error' && <p className="image-annotation-error" role="alert">{error}</p>}
    </Modal>
  )
}
