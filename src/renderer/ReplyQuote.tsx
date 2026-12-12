import { Button } from 'antd'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ui } from '@shared/ui-language'

function readSelection(element: HTMLElement | null) {
  const selection = window.getSelection()
  if (!element || !selection || selection.isCollapsed || selection.rangeCount !== 1) return
  const range = selection.getRangeAt(0)
  if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return
  const text = selection.toString()
  if (!text.trim() || text.length > 8_000) return
  return { selection, range, text }
}

export function ReplyQuote({ children, onQuote }: {
  children: ReactNode
  onQuote?: (text: string) => boolean
}) {
  const contentRef = useRef<HTMLDivElement>(null)
  const [anchor, setAnchor] = useState<{ left: number; top: number }>()
  const updateAnchor = () => {
    const content = contentRef.current
    const selected = readSelection(content)
    if (!content || !selected) {
      setAnchor(undefined)
      return
    }
    const edge = Array.from(selected.range.getClientRects()).at(-1)
    if (!edge) return
    const bounds = content.getBoundingClientRect()
    setAnchor({
      left: Math.max(0, Math.min(edge.left - bounds.left, bounds.width - 156)),
      top: edge.bottom - bounds.top,
    })
  }

  useEffect(() => {
    if (!anchor) return
    function clearOutsideSelection() {
      if (!readSelection(contentRef.current)) setAnchor(undefined)
    }
    document.addEventListener('selectionchange', clearOutsideSelection)
    return () => document.removeEventListener('selectionchange', clearOutsideSelection)
  }, [anchor])

  if (!onQuote) return children
  return (
    <div className="reply-quote">
      <div ref={contentRef} onPointerUp={updateAnchor} onKeyUp={updateAnchor}>{children}</div>
      {anchor && (
        <div className="reply-quote-action" style={anchor} onPointerDown={(event) => event.preventDefault()}>
          <Button size="small" onClick={() => {
            const selected = readSelection(contentRef.current)
            if (selected && onQuote(selected.text)) selected.selection.removeAllRanges()
            setAnchor(undefined)
          }}>
            {ui("引用到输入框")}
          </Button>
        </div>
      )}
    </div>
  )
}
