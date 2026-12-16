import { useEffect, useRef, useState } from 'react'
import { loadPptViewer } from '@file-viewer/ppt'
import type { MountedPptViewer, PptViewerRuntime } from '@file-viewer/ppt'
import { ui } from '@shared/ui-language'

export function LegacyPptViewer({ data }: { data: ArrayBuffer }) {
  const mountRef = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => {
    const target = mountRef.current
    if (!target) return
    let cancelled = false
    let runtime: PptViewerRuntime | undefined
    let mounted: MountedPptViewer | undefined
    let resizeObserver: ResizeObserver | undefined
    setReady(false)
    setError(false)

    const close = async () => {
      resizeObserver?.disconnect()
      const currentMounted = mounted
      const currentRuntime = runtime
      mounted = undefined
      runtime = undefined
      if (currentMounted) await currentMounted.close().catch(() => {})
      if (currentRuntime) await currentRuntime.close().catch(() => {})
    }

    void (async () => {
      try {
        runtime = await loadPptViewer({ worker: false })
        if (cancelled) {
          await close()
          return
        }
        const mountOptions = {
          replace: true,
          className: 'legacy-ppt-slides',
          scale: 1,
          pixelRatio: 1,
          virtualize: true,
          rootMargin: '150% 0px',
        }
        mounted = await runtime.mount(target, data.slice(0), mountOptions)
        if (cancelled) {
          await close()
          return
        }
        const document = mounted.document
        const fitSlides = () => {
          if (!mounted || cancelled) return
          const availableWidth = Math.max(1, target.clientWidth - 40)
          const scale = Math.min(1, availableWidth / document.width)
          mountOptions.scale = scale
          for (const canvas of mounted.canvases) {
            const page = canvas.parentElement
            if (page) {
              page.style.width = `${document.width * scale}px`
              page.style.height = `${document.height * scale}px`
            }
            canvas.style.width = '100%'
            canvas.style.height = '100%'
          }
        }
        fitSlides()
        resizeObserver = new ResizeObserver(fitSlides)
        resizeObserver.observe(target)
        setReady(true)
      } catch {
        if (!cancelled) setError(true)
        await close()
      }
    })()

    return () => {
      cancelled = true
      void close()
    }
  }, [data])

  return (
    <div className="document-file-viewer legacy-ppt-viewer">
      <div ref={mountRef} className="legacy-ppt-mount" />
      {!ready && !error && <div className="legacy-ppt-status" role="status">{ui("正在加载文档…")}</div>}
      {error && <div className="browser-error legacy-ppt-error" role="alert">{ui("附件内容不可用，请下载后查看。")}</div>}
    </div>
  )
}
