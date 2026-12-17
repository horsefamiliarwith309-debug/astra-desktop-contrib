import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { Button, Modal } from 'antd'
import { CheckOutlined, DeleteOutlined, EditOutlined, RollbackOutlined } from '@ant-design/icons'
import { ui } from '@shared/ui-language'
import { MAX_IMAGE_BYTES } from '@shared/constants'
import type { FileAttachmentInput } from '@shared/types'
import {
  annotatedFileName,
  hasRectangleArea,
  normalizedImagePoint,
  rectangleFromPoints,
  rectanglePixels,
  type NormalizedPoint,
  type NormalizedRectangle,
} from './image-annotation'

type ImageAnnotationModalProps = {
  file: FileAttachmentInput
  onCancel: () => void
  onConfirm: (file: FileAttachmentInput) => void
}

function drawImage(canvas: HTMLCanvasElement, image: HTMLImageElement, rectangles: NormalizedRectangle[], color: string) {
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas is unavailable')
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  context.strokeStyle = color
  context.lineWidth = Math.max(3, Math.round(Math.max(canvas.width, canvas.height) / 360))
  context.lineJoin = 'round'
  for (const annotation of rectangles) {
    const rectangle = rectanglePixels(annotation, canvas.width, canvas.height)
    context.strokeRect(rectangle.x, rectangle.y, rectangle.width, rectangle.height)
  }
}

function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error || new Error('Unable to read annotated image'))
    reader.readAsDataURL(blob)
  })
}

export function ImageAnnotationModal({ file, onCancel, onConfirm }: ImageAnnotationModalProps) {
  const imageRef = useRef<HTMLImageElement | null>(null)
  const dragStart = useRef<NormalizedPoint | null>(null)
  const [open, setOpen] = useState(true)
  const [transitionReady, setTransitionReady] = useState(false)
  const [editing, setEditing] = useState(false)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [rectangles, setRectangles] = useState<NormalizedRectangle[]>([])
  const [draftRectangle, setDraftRectangle] = useState<NormalizedRectangle | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const annotationColor = useCallback(() => (
    getComputedStyle(document.documentElement).getPropertyValue('--color-danger').trim()
  ), [])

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

  const startRectangle = (event: PointerEvent<SVGSVGElement>) => {
    if (!editing || !transitionReady || status !== 'ready' || saving || event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const start = point(event)
    dragStart.current = start
    setDraftRectangle(rectangleFromPoints(start, start))
  }

  const updateRectangle = (event: PointerEvent<SVGSVGElement>) => {
    if (!dragStart.current) return
    setDraftRectangle(rectangleFromPoints(dragStart.current, point(event)))
  }

  const finishRectangle = (event: PointerEvent<SVGSVGElement>) => {
    const start = dragStart.current
    if (!start) return
    const rectangle = rectangleFromPoints(start, point(event))
    dragStart.current = null
    setDraftRectangle(null)
    if (hasRectangleArea(rectangle)) setRectangles((current) => [...current, rectangle])
  }

  const cancelRectangle = () => {
    dragStart.current = null
    setDraftRectangle(null)
  }

  const confirm = async () => {
    const image = imageRef.current
    if (!image || rectangles.length === 0 || saving) return
    setSaving(true)
    setError('')
    try {
      const output = document.createElement('canvas')
      drawImage(output, image, rectangles, annotationColor())
      const blob = await new Promise<Blob>((resolve, reject) => {
        output.toBlob((result) => result ? resolve(result) : reject(new Error('Unable to encode annotated image')), 'image/png')
      })
      if (blob.size > MAX_IMAGE_BYTES) {
        setSaving(false)
        setError(ui('单张图片不能超过 5 MB。'))
        return
      }
      const dataUrl = await blobDataUrl(blob)
      onConfirm({ name: annotatedFileName(file.name), mimeType: 'image/png', size: blob.size, dataUrl })
      setOpen(false)
    } catch {
      setSaving(false)
      setError(ui('生成标注图片失败，请重试。'))
    }
  }

  const imageWidth = imageRef.current?.naturalWidth || 0
  const imageHeight = imageRef.current?.naturalHeight || 0
  const previewRectangles = draftRectangle ? [...rectangles, draftRectangle] : rectangles
  const strokeWidth = Math.max(3, Math.round(Math.max(imageWidth, imageHeight) / 360))

  return (
    <Modal
      open={open}
      centered
      width={960}
      className="image-annotation-modal"
      title={editing ? ui('标注图片') : file.name}
      destroyOnHidden
      afterClose={onCancel}
      afterOpenChange={setTransitionReady}
      closable={!saving}
      keyboard={!saving}
      mask={{ closable: false }}
      onCancel={() => { if (!saving) setOpen(false) }}
      footer={editing ? (
        <div className="image-annotation-footer">
          <div className="image-annotation-tools">
            <Button icon={<RollbackOutlined />} disabled={saving || rectangles.length === 0} onClick={() => setRectangles((current) => current.slice(0, -1))}>{ui('撤销')}</Button>
            <Button icon={<DeleteOutlined />} disabled={saving || rectangles.length === 0} onClick={() => setRectangles([])}>{ui('清除')}</Button>
          </div>
          <div className="image-annotation-actions">
            <Button disabled={saving} onClick={() => setOpen(false)}>{ui('取消')}</Button>
            <Button type="primary" icon={<CheckOutlined />} loading={saving} disabled={rectangles.length === 0} onClick={() => void confirm()}>{ui('确认标注')}</Button>
          </div>
        </div>
      ) : (
        <div className="image-annotation-actions">
          <Button onClick={() => setOpen(false)}>{ui('关闭')}</Button>
          <Button type="primary" icon={<EditOutlined />} disabled={status !== 'ready' || !transitionReady} onClick={() => setEditing(true)}>{ui('标注图片')}</Button>
        </div>
      )}
    >
      <div className="image-annotation-stage">
        {status === 'loading' && <span role="status">{ui('正在加载图片')}</span>}
        {status === 'error' && <span role="alert">{error}</span>}
        {status === 'ready' && (
          <svg
            className={`image-annotation-canvas ${editing ? 'is-editing' : ''}`}
            width={imageWidth}
            height={imageHeight}
            viewBox={`0 0 ${imageWidth} ${imageHeight}`}
            role="img"
            aria-label={file.name}
            data-annotation-count={rectangles.length}
            onPointerDown={startRectangle}
            onPointerMove={updateRectangle}
            onPointerUp={finishRectangle}
            onPointerCancel={cancelRectangle}
          >
            <image href={file.dataUrl} width={imageWidth} height={imageHeight} pointerEvents="none" />
            {previewRectangles.map((annotation, index) => {
              const rectangle = rectanglePixels(annotation, imageWidth, imageHeight)
              return <rect key={index} {...rectangle} fill="none" stroke="var(--color-danger)" strokeWidth={strokeWidth} strokeLinejoin="round" pointerEvents="none" />
            })}
          </svg>
        )}
      </div>
      {editing && <p className="image-annotation-hint">{ui('拖拽以矩形框选')}</p>}
      {editing && error && <p className="image-annotation-error" role="alert">{error}</p>}
    </Modal>
  )
}
