import { ui } from '@shared/ui-language'
import { useEffect, useState } from 'react'
import { Button, Checkbox, Empty, Input, Modal, Tabs } from 'antd'
import type { CodexDetection, CodexImportItem, CodexImportOptions, CodexResourceKey } from '@shared/types'
import { codexWorkspaceConversations, setCodexWorkspaceSelected, type CodexImportChosen, type CodexImportGroup } from './codex-import-selection'

export type CodexImportSelection = Pick<CodexImportOptions,
  'includeConversations' | 'includeWorkspaces' | 'includeWorkspaceSkills' | 'selectedWorkspaces' | 'selectedConversationIds' | 'resources' | 'selectedResources'>

type Group = CodexImportGroup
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
  const linkWorkspaceConversations = sourceLabel === 'Codex'
  const [active, setActive] = useState<Group>('workspaces')
  const [chosen, setChosen] = useState<CodexImportChosen>({})
  const [includeWorkspaceSkills, setIncludeWorkspaceSkills] = useState(false)
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [expandedWorkspace, setExpandedWorkspace] = useState<string | null>(null)
  const [conversationLimit, setConversationLimit] = useState(PAGE_SIZE)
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
    setExpandedWorkspace(null)
    setConversationLimit(PAGE_SIZE)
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
  const selectedConversationIds = new Set(selected('conversations'))
  const total = groups.reduce((sum, group) => sum + selected(group).length, 0)
  const normalized = query.trim().toLocaleLowerCase()
  const matches = items[active].filter((item) => [item.label, item.detail].some((value) => value?.toLocaleLowerCase().includes(normalized)))
  const toggle = (group: Group, id: string, checked: boolean) => {
    const ids = new Set(selected(group))
    if (checked) ids.add(id)
    else ids.delete(id)
    setChosen({ ...chosen, [group]: [...ids] })
  }
  const toggleWorkspace = (id: string, checked: boolean) => {
    setChosen(setCodexWorkspaceSelected(chosen, detection, id, checked))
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
        onChange={(key) => {
          setActive(key as Group)
          setQuery('')
          setLimit(PAGE_SIZE)
          setExpandedWorkspace(null)
          setConversationLimit(PAGE_SIZE)
        }}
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
                <Button disabled={!matches.length} onClick={() => {
                  if (key === 'workspaces' && linkWorkspaceConversations) {
                    setChosen(matches.reduce((current, item) => setCodexWorkspaceSelected(current, detection, item.id, true), chosen))
                  } else {
                    setChosen({ ...chosen, [key]: [...new Set([...selectedIds, ...matches.map((item) => item.id)])] })
                  }
                }}>{ui("全选")}</Button>
                <Button disabled={!selectedIds.size} onClick={() => {
                  if (key === 'workspaces' && linkWorkspaceConversations) {
                    setChosen(selected('workspaces').reduce((current, id) => setCodexWorkspaceSelected(current, detection, id, false), chosen))
                  } else {
                    setChosen({ ...chosen, [key]: [] })
                  }
                }}>{ui("清空")}</Button>
              </div>
              <div className="codex-selection-workspace-heading">
                <span aria-live="polite">{key === 'workspaces' && linkWorkspaceConversations
                  ? ui`已选 ${selectedIds.size} 个工作区 · ${selectedConversationIds.size} 条对话 · 共 ${items[key].length} 个工作区`
                  : ui`已选 ${selectedIds.size} 项 · 共 ${items[key].length} 项`}</span>
              </div>
              <div className="codex-selection-workspace-list">
                {matches.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("没有匹配的导入条目")} /> : matches.slice(0, limit).map((item) => {
                  const conversations = key === 'workspaces' && linkWorkspaceConversations ? codexWorkspaceConversations(detection, item.id) : []
                  const selectedConversationCount = conversations.filter((conversation) => selectedConversationIds.has(conversation.id)).length
                  const expanded = expandedWorkspace === item.id
                  return (
                    <div className="codex-selection-workspace-entry" key={item.id}>
                      <div className="codex-selection-workspace-summary">
                        <Checkbox
                          className="codex-selection-workspace-item"
                          checked={selectedIds.has(item.id)}
                          indeterminate={selectedConversationCount > 0 && selectedConversationCount < conversations.length}
                          onChange={(event) => key === 'workspaces' && linkWorkspaceConversations
                            ? toggleWorkspace(item.id, event.target.checked)
                            : toggle(key, item.id, event.target.checked)}
                        >
                          <span className="codex-selection-workspace-copy">
                            <strong>{item.label}</strong>
                            {item.detail && <small title={item.detail}>{item.detail}</small>}
                          </span>
                        </Checkbox>
                        {conversations.length > 0 && (
                          <Button
                            type="text"
                            size="small"
                            className="codex-selection-workspace-conversation-toggle"
                            aria-label={expanded ? ui`收起 ${item.label} 的对话` : ui`选择 ${item.label} 的对话`}
                            aria-expanded={expanded}
                            onClick={() => {
                              setExpandedWorkspace(expanded ? null : item.id)
                              setConversationLimit(PAGE_SIZE)
                            }}
                          >{ui`对话 ${selectedConversationCount}/${conversations.length}`}</Button>
                        )}
                      </div>
                      {expanded && (
                        <div className="codex-selection-workspace-conversations">
                          {conversations.slice(0, conversationLimit).map((conversation) => (
                            <Checkbox
                              key={conversation.id}
                              className="codex-selection-workspace-item codex-selection-conversation-item"
                              checked={selectedConversationIds.has(conversation.id)}
                              onChange={(event) => toggle('conversations', conversation.id, event.target.checked)}
                            >
                              <span className="codex-selection-workspace-copy"><strong>{conversation.label}</strong></span>
                            </Checkbox>
                          ))}
                          {conversations.length > conversationLimit && (
                            <Button type="link" onClick={() => setConversationLimit((current) => current + PAGE_SIZE)}>{ui("展示更多")}</Button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
                {matches.length > limit && <Button type="link" onClick={() => setLimit((current) => current + PAGE_SIZE)}>{ui("展示更多")}</Button>}
              </div>
              {key === 'workspaces' && linkWorkspaceConversations && <p className="codex-selection-hint">{ui("勾选工作区会同时选中其中的对话，可展开后取消单条。")}</p>}
              {key === 'workspaces' && linkWorkspaceConversations && selected('workspaces').length > 0 && selectedConversationIds.size === 0 && (
                <p className="codex-selection-hint codex-selection-warning" role="status">{ui("当前仅导入工作区，不会带入对话。")}</p>
              )}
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
