import { ui } from '@shared/ui-language'
import { useEffect, useState } from 'react'
import { Button, Checkbox, Empty, Input, Modal, Tabs } from 'antd'
import type { CodexDetection, CodexImportItem, CodexImportOptions, CodexResourceKey } from '@shared/types'

export type CodexImportSelection = Pick<CodexImportOptions,
  'includeConversations' | 'includeWorkspaces' | 'includeWorkspaceSkills' | 'selectedWorkspaces' | 'selectedConversationIds' | 'resources' | 'selectedResources'>

type Group = 'workspaces' | 'conversations' | CodexResourceKey
const groups: Group[] = ['workspaces', 'conversations', 'skills', 'mcpServers', 'plugins', 'memories', 'automations']
const resourceGroups: CodexResourceKey[] = ['skills', 'mcpServers', 'plugins', 'memories', 'automations']
const PAGE_SIZE = 80

export function CodexImportSelectionModal({ open, detection, sourceLabel = 'Codex', supportsWorkspaceSkills = true, initialSelection, onCancel, onConfirm }: {
  open: boolean
  detection: CodexDetection
  sourceLabel?: string
  supportsWorkspaceSkills?: boolean
  initialSelection: CodexImportSelection | null
  onCancel: () => void
  onConfirm: (selection: CodexImportSelection) => void
}) {
  const [active, setActive] = useState<Group>('workspaces')
  const [chosen, setChosen] = useState<Partial<Record<Group, string[]>>>({})
  const [includeWorkspaceSkills, setIncludeWorkspaceSkills] = useState(false)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const labels: Record<Group, string> = {
    workspaces: ui("工作区"),
    conversations: ui("对话"),
    skills: 'Skill',
    mcpServers: ui("MCP 连接器"),
    plugins: ui("插件"),
    memories: ui("记忆"),
    automations: ui("定时任务"),
  }

  useEffect(() => {
    if (!open) return
    setChosen({
      ...initialSelection?.selectedResources,
      workspaces: initialSelection?.selectedWorkspaces,
      conversations: initialSelection?.selectedConversationIds,
    })
    setActive('workspaces')
    setIncludeWorkspaceSkills(initialSelection?.includeWorkspaceSkills === true)
    setQuery('')
    setLimit(PAGE_SIZE)
  }, [open, initialSelection])

  const projects = new Map(detection.workspaceItems.map((item) => [item.path, item.name]))
  const items: Record<Group, CodexImportItem[]> = {
    workspaces: detection.workspaceItems.map((item) => ({
      id: item.path, label: item.name, detail: item.path,
    })),
    conversations: (detection.conversationItems || []).map((item) => ({
      ...item, detail: projects.get(item.workspacePath) || item.workspacePath,
    })),
    skills: detection.resourceItems?.skills || [],
    mcpServers: detection.resourceItems?.mcpServers || [],
    plugins: detection.resourceItems?.plugins || [],
    memories: detection.resourceItems?.memories || [],
    automations: detection.resourceItems?.automations || [],
  }
  const selected = (group: Group) => {
    const available = new Set(items[group].map((item) => item.id))
    return (chosen[group] || []).filter((id) => available.has(id))
  }
  const selectedIds = new Set(selected(active))
  const total = groups.reduce((sum, group) => sum + selected(group).length, 0)
  const normalized = query.trim().toLocaleLowerCase()
  const matches = items[active].filter((item) => [item.label, item.detail].some((value) => value?.toLocaleLowerCase().includes(normalized)))
  const toggle = (id: string, checked: boolean) => {
    if (checked) selectedIds.add(id)
    else selectedIds.delete(id)
    setChosen({ ...chosen, [active]: [...selectedIds] })
  }
  const confirm = () => {
    const selectedWorkspaces = selected('workspaces')
    const selectedConversationIds = selected('conversations')
    const selectedResources = Object.fromEntries(resourceGroups.map((group) => [group, selected(group)])) as Record<CodexResourceKey, string[]>
    onConfirm({
      includeWorkspaces: Boolean(selectedWorkspaces.length),
      includeWorkspaceSkills: includeWorkspaceSkills && selectedWorkspaces.length > 0,
      includeConversations: Boolean(selectedConversationIds.length),
      selectedWorkspaces,
      selectedConversationIds,
      resources: Object.fromEntries(resourceGroups.map((group) => [group, selectedResources[group].length > 0])),
      selectedResources,
    })
  }

  return (
    <Modal
      wrapClassName="codex-import-selection-modal"
      title={ui`选择 ${sourceLabel} 导入内容`}
      open={open}
      width={720}
      okText={ui`确认选择（${total}）`}
      cancelText={ui("取消")}
      okButtonProps={{ disabled: !total }}
      onCancel={onCancel}
      onOk={confirm}
    >
      <Tabs
        activeKey={active}
        onChange={(key) => { setActive(key as Group); setQuery(''); setLimit(PAGE_SIZE) }}
        items={groups.map((key) => ({
          key,
          label: selected(key).length ? `${labels[key]} · ${selected(key).length}` : labels[key],
          children: key === active ? (
            <section className="codex-selection-workspaces">
              <div className="codex-selection-workspace-tools">
                <Input.Search
                  aria-label={ui("搜索导入条目")}
                  placeholder={ui("搜索导入条目")}
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setLimit(PAGE_SIZE) }}
                />
                <Button disabled={!matches.length} onClick={() => setChosen({
                  ...chosen, [key]: [...new Set([...selectedIds, ...matches.map((item) => item.id)])],
                })}>{ui("全选")}</Button>
                <Button disabled={!selectedIds.size} onClick={() => setChosen({ ...chosen, [key]: [] })}>{ui("清空")}</Button>
              </div>
              <div className="codex-selection-workspace-heading">
                <span aria-live="polite">{ui`已选 ${selectedIds.size} 项 · 共 ${items[key].length} 项`}</span>
              </div>
              <div className="codex-selection-workspace-list">
                {matches.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("没有匹配的导入条目")} /> : matches.slice(0, limit).map((item) => (
                  <Checkbox key={item.id} className="codex-selection-workspace-item" checked={selectedIds.has(item.id)} onChange={(event) => toggle(item.id, event.target.checked)}>
                    <span className="codex-selection-workspace-copy">
                      <strong>{item.label}</strong>
                      {item.detail && <small title={item.detail}>{item.detail}</small>}
                    </span>
                  </Checkbox>
                ))}
                {matches.length > limit && <Button type="link" onClick={() => setLimit((current) => current + PAGE_SIZE)}>{ui("展示更多")}</Button>}
              </div>
              {key === 'conversations' && <p className="codex-selection-hint">{ui("对话沿用轻量导入。会话所需的工作区会按需建立。")}</p>}
              {key === 'skills' && <>
                <p className="codex-selection-hint">{ui("导入选中的全局 Skill 及随附文件。同名的 Astra Skill 保留原版本。")}</p>
                {supportsWorkspaceSkills && (
                  <Checkbox checked={includeWorkspaceSkills && selected('workspaces').length > 0} disabled={!selected('workspaces').length}
                    onChange={(event) => setIncludeWorkspaceSkills(event.target.checked)}>
                    {ui("同时导入所选独立工作区的项目 Skill")}
                  </Checkbox>
                )}
              </>}
            </section>
          ) : null,
        }))}
      />
    </Modal>
  )
}
