import { ui } from '@shared/ui-language'
import { useEffect, useMemo, useState } from 'react'
import { Button, Checkbox, Empty, Input, Modal } from 'antd'
import type { CodexDetection, CodexImportOptions } from '@shared/types'

type ResourceKey = 'automations' | 'memories' | 'skills' | 'mcpServers' | 'plugins'
type Resources = NonNullable<CodexImportOptions['resources']>

export type CodexImportSelection = Pick<CodexImportOptions, 'includeConversations' | 'includeWorkspaces' | 'selectedWorkspaces' | 'resources'>

const resourceLabels: Array<{ key: ResourceKey; label: string; count: (detection: CodexDetection) => number }> = [
  { key: 'automations', get label() { return ui("定时任务") }, count: (detection) => detection.automations },
  { key: 'memories', get label() { return ui("记忆") }, count: (detection) => detection.memories },
  { key: 'skills', label: 'Skill', count: (detection) => detection.skills },
  { key: 'mcpServers', get label() { return ui("MCP 连接器") }, count: (detection) => detection.mcpServers },
  { key: 'plugins', get label() { return ui("插件") }, count: (detection) => detection.plugins },
]

export function CodexImportSelectionModal({ open, detection, initialSelection, onCancel, onConfirm }: {
  open: boolean
  detection: CodexDetection
  initialSelection: CodexImportSelection | null
  onCancel: () => void
  onConfirm: (selection: CodexImportSelection) => void
}) {
  const [includeConversations, setIncludeConversations] = useState(true)
  const [includeWorkspaces, setIncludeWorkspaces] = useState(true)
  const [resources, setResources] = useState<Resources>({})
  const [selectedWorkspaces, setSelectedWorkspaces] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const workspaceItems = detection.workspaceItems || []

  useEffect(() => {
    if (!open) return
    setIncludeConversations(initialSelection?.includeConversations !== false)
    setIncludeWorkspaces(initialSelection?.includeWorkspaces !== false)
    setResources({
      ...Object.fromEntries(resourceLabels.map(({ key }) => [key, true])),
      ...initialSelection?.resources,
    })
    setSelectedWorkspaces(initialSelection?.selectedWorkspaces ?? workspaceItems.map((workspace) => workspace.path))
    setQuery('')
  }, [open, detection, initialSelection])

  const filteredWorkspaces = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase()
    return normalized ? workspaceItems.filter((workspace) => `${workspace.name} ${workspace.path}`.toLocaleLowerCase().includes(normalized)) : workspaceItems
  }, [query, workspaceItems])
  const selected = new Set(selectedWorkspaces)
  const hasWorkspaceSelection = includeConversations || includeWorkspaces
  const hasResourceSelection = Object.values(resources).some(Boolean)
  const valid = (hasWorkspaceSelection || hasResourceSelection) && (!hasWorkspaceSelection || selected.size > 0)

  return (
    <Modal
      wrapClassName="codex-import-selection-modal"
      title={ui("选择 Codex 导入内容")}
      open={open}
      width={680}
      okText={hasWorkspaceSelection ? ui`确认选择（${selected.size}）` : ui("确认选择")}
      cancelText={ui("取消")}
      okButtonProps={{ disabled: !valid }}
      onCancel={onCancel}
      onOk={() => onConfirm({
        includeConversations,
        includeWorkspaces,
        selectedWorkspaces: hasWorkspaceSelection ? selectedWorkspaces : [],
        resources,
      })}
    >
      <div className="codex-selection-resources">
        <Checkbox
          checked={includeConversations}
          onChange={(event) => {
            setIncludeConversations(event.target.checked)
            if (event.target.checked) setIncludeWorkspaces(true)
          }}
        >{ui("对话（")}{detection.allowedConversations}）
        </Checkbox>
        <Checkbox checked={includeWorkspaces} disabled={includeConversations} onChange={(event) => setIncludeWorkspaces(event.target.checked)}>{ui("工作区（")}{detection.allowedWorkspaces}）
        </Checkbox>
        {resourceLabels.map(({ key, label, count }) => (
          <Checkbox
            key={key}
            checked={resources[key] !== false}
            onChange={(event) => setResources((current) => ({ ...current, [key]: event.target.checked }))}
          >
            {label}（{count(detection)}）
          </Checkbox>
        ))}
      </div>

      <section className="codex-selection-workspaces">
        <div className="codex-selection-workspace-heading">
          <strong>{ui("选择工作区")}</strong>
          <span aria-live="polite">{ui("已选") + " "}{selected.size}{" " + ui("个 · 共") + " "}{workspaceItems.length}{" " + ui("个")}</span>
        </div>
        <div className="codex-selection-workspace-tools">
          <Input.Search
            aria-label={ui("搜索 Codex 工作区")}
            placeholder={ui("搜索名称或路径")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button onClick={() => setSelectedWorkspaces(workspaceItems.map((workspace) => workspace.path))}>{ui("全选")}</Button>
          <Button onClick={() => setSelectedWorkspaces([])}>{ui("清空")}</Button>
        </div>
        <div className="codex-selection-workspace-list">
          {filteredWorkspaces.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("没有匹配的工作区")} /> : filteredWorkspaces.map((workspace) => (
            <Checkbox
              key={workspace.path}
              className="codex-selection-workspace-item"
              checked={selected.has(workspace.path)}
              disabled={!hasWorkspaceSelection}
              onChange={(event) => setSelectedWorkspaces((current) => event.target.checked
                ? [...new Set([...current, workspace.path])]
                : current.filter((workspacePath) => workspacePath !== workspace.path))}
            >
              <span className="codex-selection-workspace-copy">
                <span><strong>{workspace.name}</strong><small>{workspace.conversations}{" " + ui("条对话")}{workspace.available ? '' : ui(" · 目录不可用")}</small></span>
                <code>{workspace.path}</code>
              </span>
            </Checkbox>
          ))}
        </div>
        {!hasWorkspaceSelection && <div className="codex-selection-hint">{ui("当前只导入资源，不创建工作区或导入对话。")}</div>}
        {hasWorkspaceSelection && selected.size === 0 && <div className="codex-selection-hint">{ui("至少选择一个工作区，或关闭对话与工作区。")}</div>}
      </section>
    </Modal>
  )
}
