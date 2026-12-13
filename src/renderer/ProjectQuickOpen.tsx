import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Empty, Input, Modal, Spin } from 'antd'
import { SearchOutlined } from '@ant-design/icons'
import type { ConversationTarget, DocumentPreview } from '@shared/types'
import { productText, ui } from '@shared/ui-language'

export function ProjectQuickOpen({ revision, workspaceName, target, onClose, onOpen }: {
  revision: number
  workspaceName: string
  target: ConversationTarget
  onClose: () => void
  onOpen: (preview: DocumentPreview | null) => void
}) {
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<{ query: string; items: string[]; error?: string }>()
  const [index, setIndex] = useState(0)
  const [opening, setOpening] = useState(false)
  const [openError, setOpenError] = useState('')
  const term = query.trim()
  const current = search?.query === term ? search : undefined
  const items = current?.items ?? []
  useEffect(() => {
    if (!term) return
    let active = true
    const timer = window.setTimeout(() => {
      void window.astraDesktop.searchProjectFiles(revision, target, term).then((results) => {
        if (active) setSearch({ query: term, items: results })
      }).catch((cause: unknown) => {
        if (active) setSearch({ query: term, items: [], error: cause instanceof Error ? cause.message : String(cause) })
      })
    }, 120)
    return () => { active = false; window.clearTimeout(timer) }
  }, [revision, target, term])

  const open = async (file: string | undefined) => {
    if (!file || opening) return
    setOpening(true)
    setOpenError('')
    try {
      const preview = await window.astraDesktop.openProjectFile(revision, target, file)
      if (mounted.current) onOpen(preview)
    } catch (cause) {
      setOpenError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setOpening(false)
    }
  }

  return (
    <Modal open title={ui("快速打开项目文件")} footer={null} onCancel={onClose} width={640} className="project-quick-open">
      <Input aria-label={ui("文件名或路径")} placeholder={ui("文件名或路径")} prefix={<SearchOutlined />} autoFocus
        value={query} onChange={(event) => { setQuery(event.target.value); setIndex(0); setOpenError('') }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Enter') { event.preventDefault(); void open(items[index]); return }
          if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && items.length) {
            event.preventDefault()
            const next = (index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length
            setIndex(next)
            document.getElementById('project-file-' + next)?.scrollIntoView({ block: 'nearest' })
          }
        }} />
      <p className="settings-help">{workspaceName}</p>
      {(current?.error || openError) && <Alert type="error" showIcon title={productText(current?.error || openError)} />}
      {term && !current && <Spin aria-label={ui("正在搜索文件…")} />}
      {current && !current.error && (items.length ? (
        <div className="project-quick-results" aria-label={ui("项目文件结果")}>
          {items.map((file, position) => (
            <Button key={file} id={'project-file-' + position} type={position === index ? 'default' : 'text'}
              title={file} disabled={opening} onClick={() => void open(file)}>{file}</Button>
          ))}
        </div>
      ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("没有匹配的项目文件")} />)}
    </Modal>
  )
}
