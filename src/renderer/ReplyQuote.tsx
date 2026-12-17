import { Button } from 'antd'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ui } from '@shared/ui-language'

function containsNode(element: HTMLElement, node: Node): boolean {
  let current: Node | null = node
  while (current) {
    if (current === element) return true
    current = current instanceof ShadowRoot ? current.host : current.parentNode
  }
  return false
}

function selectableTextNodes(root: Node): Text[] {
  const nodes: Text[] = []
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      nodes.push(node as Text)
      return
    }
    if (node instanceof HTMLElement && node.shadowRoot) visit(node.shadowRoot)
    node.childNodes.forEach(visit)
  }
  visit(root)
  return nodes
}

function normalizedTextIndex(value: string) {
  let normalized = ''
  const source: number[] = []
  let pendingSpace = -1
  for (let index = 0; index < value.length; index += 1) {
    if (/\s/.test(value[index])) {
      if (normalized) pendingSpace = index
      continue
    }
    if (pendingSpace >= 0) {
      normalized += ' '
      source.push(pendingSpace)
    }
    normalized += value[index]
    source.push(index)
    pendingSpace = -1
  }
  return { normalized, source }
}

/** Restore a quote in rendered text, source text, or an open shadow-root viewer. */
export function restoreTextSelection(element: HTMLElement | null, text: string): boolean {
  if (!element || !text) return false
  const nodes = selectableTextNodes(element)
  const direct = nodes.find((node) => node.data.includes(text))
  if (direct) {
    const offset = direct.data.indexOf(text)
    const range = document.createRange()
    range.setStart(direct, offset)
    range.setEnd(direct, offset + text.length)
    direct.parentElement?.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' })
    element.focus({ preventScroll: true })
    const selection = window.getSelection()
    if (!selection) return false
    selection.removeAllRanges()
    selection.addRange(range)
    return selection.toString() === text
  }
  for (const separator of ['', '\n']) {
    const segments: Array<{ node: Text; start: number; end: number }> = []
    let combined = ''
    for (const node of nodes) {
      if (combined && separator) combined += separator
      const start = combined.length
      combined += node.data
      segments.push({ node, start, end: combined.length })
    }
    let start = combined.indexOf(text)
    let end = start < 0 ? -1 : start + text.length
    if (start < 0) {
      const haystack = normalizedTextIndex(combined)
      const needle = text.trim().replace(/\s+/g, ' ')
      const normalizedStart = haystack.normalized.indexOf(needle)
      if (!needle || normalizedStart < 0) continue
      start = haystack.source[normalizedStart]
      end = haystack.source[normalizedStart + needle.length - 1] + 1
    }
    const locate = (position: number, includeEnd = false) => {
      const segment = segments.find((item) => position < item.end || (includeEnd && position === item.end)) || segments.at(-1)
      if (!segment) return null
      return { node: segment.node, offset: Math.max(0, Math.min(segment.node.data.length, position - segment.start)) }
    }
    const from = locate(start)
    const to = locate(end, true)
    if (!from || !to) continue
    const range = document.createRange()
    range.setStart(from.node, from.offset)
    range.setEnd(to.node, to.offset)
    from.node.parentElement?.scrollIntoView({ block: 'center', inline: 'nearest' })
    element.focus({ preventScroll: true })
    const selection = window.getSelection()
    if (!selection) return false
    selection.removeAllRanges()
    selection.addRange(range)
    return !selection.isCollapsed
  }
  return false
}

function readSelection(element: HTMLElement | null) {
  const selection = window.getSelection()
  if (!element || !selection || selection.isCollapsed || selection.rangeCount !== 1) return
  const range = selection.getRangeAt(0)
  if (!containsNode(element, range.startContainer) || !containsNode(element, range.endContainer)) return
  const text = selection.toString()
  if (!text.trim() || text.length > 8_000) return
  return { selection, range, text }
}

export function ReplyQuote({ children, onQuote, className = '', actionLabel }: {
  children: ReactNode
  onQuote?: (text: string) => boolean
  className?: string
  actionLabel?: string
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
    <div className={['reply-quote', className].filter(Boolean).join(' ')}>
      <div className="reply-quote-content" ref={contentRef} tabIndex={-1} onPointerUp={updateAnchor} onKeyUp={updateAnchor}>{children}</div>
      {anchor && (
        <div className="reply-quote-action" style={anchor} onPointerDown={(event) => event.preventDefault()}>
          <Button size="small" onClick={() => {
            const selected = readSelection(contentRef.current)
            if (selected && onQuote(selected.text)) selected.selection.removeAllRanges()
            setAnchor(undefined)
          }}>
            {actionLabel || ui("引用到输入框")}
          </Button>
        </div>
      )}
    </div>
  )
}
