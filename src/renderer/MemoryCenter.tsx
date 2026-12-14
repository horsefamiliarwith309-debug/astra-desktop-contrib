import { getUiLanguage, ui } from '@shared/ui-language'
import { useCallback, useEffect, useRef, useState } from 'react'
import { App as AntApp, Alert, Button, Empty, Form, Input, Listy, Modal, Select, Skeleton, Switch, Tabs, Tag, Tooltip } from 'antd'
import { ArrowLeftOutlined, CheckOutlined, DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons'
import type { DesktopSnapshot, WorkspaceMemory, WorkspaceMemoryKind } from '@shared/types'
import { WORKSPACE_MEMORY_KINDS } from '@shared/types'
import { WorkspaceBriefingPanel } from './WorkspaceBriefingPanel'
import { RoleMemoryEditor } from './RoleMemoryEditor'
import { WorkspaceTaskTemplates } from './WorkspaceTaskTemplates'
import type { DelegatedAgentCatalog } from '@shared/types'

const kindLabels: Record<WorkspaceMemoryKind, string> = {
  get preference() { return ui("稳定偏好") },
  get convention() { return ui("技术约定") },
  get verification() { return ui("验证方式") },
  get decision() { return ui("明确决定") },
}

type EditorTarget = WorkspaceMemory | 'new' | null

export function MemoryCenter({ snapshot, onBack, onUseTemplate, onOpenConversation }: {
  snapshot: DesktopSnapshot
  onBack: () => void
  onUseTemplate: (workspaceId: string, request: string) => void
  onOpenConversation: (id: string) => void
}) {
  const { message, modal } = AntApp.useApp()
  const [workspaceId, setWorkspaceId] = useState(snapshot.settings.activeWorkspaceId)
  const [roles, setRoles] = useState<{ workspaceId: string; items: DelegatedAgentCatalog['effective'] }>()
  const [roleLoading, setRoleLoading] = useState(false)
  const [roleError, setRoleError] = useState('')
  const [memories, setMemories] = useState<WorkspaceMemory[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [editorTarget, setEditorTarget] = useState<EditorTarget>(null)
  const [editorError, setEditorError] = useState('')
  const [form] = Form.useForm<{ kind: WorkspaceMemoryKind; content: string }>()
  const requestRef = useRef(0)
  const workspace = snapshot.workspaces.find((item) => item.id === workspaceId) || snapshot.workspaces[0]
  const confirmed = memories.filter((memory) => memory.status === 'confirmed')
  const candidates = memories.filter((memory) => memory.status === 'candidate')

  async function openRoleMemory() {
    setRoleLoading(true)
    setRoleError('')
    try {
      const catalog = await window.astraDesktop.readDelegatedAgents(workspaceId)
      setRoles({ workspaceId, items: catalog.effective })
    } catch (cause) {
      setRoleError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setRoleLoading(false)
    }
  }

  const load = useCallback(async () => {
    const request = ++requestRef.current
    setLoading(true)
    setError('')
    try {
      const value = await window.astraDesktop.listWorkspaceMemories(workspaceId)
      if (request === requestRef.current) setMemories(value)
    } catch (cause) {
      if (request === requestRef.current) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [workspaceId])

  useEffect(() => {
    setMemories([])
    void load()
    return () => { requestRef.current += 1 }
  }, [load])

  useEffect(() => {
    if (!editorTarget) return
    setEditorError('')
    form.setFieldsValue(editorTarget === 'new'
      ? { kind: 'preference', content: '' }
      : { kind: editorTarget.kind, content: editorTarget.content })
  }, [editorTarget, form])

  const run = async (id: string, action: () => Promise<unknown>, success: string) => {
    if (busyId) return
    setBusyId(id)
    setError('')
    try {
      await action()
      message.success(success)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId('')
    }
  }

  const remove = (memory: WorkspaceMemory) => {
    modal.confirm({
      title: memory.status === 'candidate' ? ui("忽略这条候选记忆？") : ui("删除这条长期记忆？"),
      content: memory.content,
      okText: memory.status === 'candidate' ? ui("忽略") : ui("删除"),
      okButtonProps: { danger: true },
      cancelText: ui("取消"),
      onOk: () => run(memory.id, () => window.astraDesktop.deleteWorkspaceMemory(memory.id), memory.status === 'candidate' ? ui("已忽略候选") : ui("记忆已删除")),
    })
  }

  const clear = () => {
    modal.confirm({
      title: ui`清空 ${workspace?.name || ui("当前工作区")} 的记忆？`,
      content: ui`将删除 ${confirmed.length} 条长期记忆和 ${candidates.length} 条候选记忆，不影响任何会话。`,
      okText: ui("全部清空"),
      okButtonProps: { danger: true },
      cancelText: ui("取消"),
      onOk: () => run('clear', () => window.astraDesktop.clearWorkspaceMemories(workspaceId), ui("工作区记忆已清空")),
    })
  }

  const saveEditor = async (values: { kind: WorkspaceMemoryKind; content: string }) => {
    if (!editorTarget) return
    setBusyId('editor')
    setEditorError('')
    try {
      if (editorTarget === 'new') await window.astraDesktop.createWorkspaceMemory(workspaceId, values.kind, values.content)
      else await window.astraDesktop.updateWorkspaceMemory(editorTarget.id, values)
      setEditorTarget(null)
      message.success(editorTarget === 'new' ? ui("长期记忆已创建") : ui("记忆已更新"))
      await load()
    } catch (cause) {
      setEditorError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyId('')
    }
  }

  const renderMemory = (memory: WorkspaceMemory) => (
    <article className="memory-row">
      <div className="memory-main">
        <div className="memory-title"><Tag>{kindLabels[memory.kind]}</Tag><time>{new Date(memory.updatedAt).toLocaleString(getUiLanguage())}</time></div>
        <span className="memory-content">{memory.content}</span>
        {memory.sourceConversationId && <small className="memory-source">{ui("来源会话：")}{snapshot.conversations.find((conversation) => conversation.id === memory.sourceConversationId)?.title || memory.sourceConversationId}</small>}
      </div>
      <div className="memory-actions">{memory.status === 'candidate' ? [
        <Tooltip key="confirm" title={ui("确认并启用")}><Button type="text" size="small" icon={<CheckOutlined />} aria-label={ui`确认记忆 ${memory.content}`} loading={busyId === memory.id} onClick={() => void run(memory.id, () => window.astraDesktop.confirmWorkspaceMemory(memory.id), ui("记忆已确认并启用"))} /></Tooltip>,
        <Tooltip key="edit" title={ui("编辑候选")}><Button type="text" size="small" icon={<EditOutlined />} aria-label={ui`编辑候选 ${memory.content}`} onClick={() => setEditorTarget(memory)} /></Tooltip>,
        <Tooltip key="delete" title={ui("忽略候选")}><Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={ui`忽略候选 ${memory.content}`} onClick={() => remove(memory)} /></Tooltip>,
      ] : [
        <Switch key="enabled" checked={memory.enabled} loading={busyId === memory.id} onChange={(enabled) => void run(memory.id, () => window.astraDesktop.updateWorkspaceMemory(memory.id, { enabled }), enabled ? ui("记忆已启用") : ui("记忆已停用"))} aria-label={ui`${memory.enabled ? ui("停用") : ui("启用")}记忆 ${memory.content}`} />,
        <Tooltip key="edit" title={ui("编辑记忆")}><Button type="text" size="small" icon={<EditOutlined />} aria-label={ui`编辑记忆 ${memory.content}`} onClick={() => setEditorTarget(memory)} /></Tooltip>,
        <Tooltip key="delete" title={ui("删除记忆")}><Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={ui`删除记忆 ${memory.content}`} onClick={() => remove(memory)} /></Tooltip>,
      ]}</div>
    </article>
  )

  const memoryList = (items: WorkspaceMemory[], empty: string) => (
    <div aria-busy={loading}>{items.length ? <Listy items={items} rowKey="id" itemRender={renderMemory} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={empty} />}</div>
  )

  return (
    <div className="memory-view">
      <header className="main-header import-header">
        <div className="header-title">
          <Button type="text" icon={<ArrowLeftOutlined />} aria-label={ui("返回聊天")} onClick={onBack} />
          <div><h1>{ui("项目资料")}</h1><div className="header-subtitle">{workspace?.path}</div></div>
        </div>
        <div className="memory-header-actions">
          <Button danger icon={<DeleteOutlined />} disabled={memories.length === 0} loading={busyId === 'clear'} onClick={clear}>{ui("清空")}</Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditorTarget('new')}>{ui("新增记忆")}</Button>
        </div>
      </header>
      <div className="memory-scroll">
        <div className="memory-content-shell">
          <div className="memory-toolbar">
            <Select value={workspaceId} onChange={(id) => { setRoleError(''); setWorkspaceId(id) }} options={snapshot.workspaces.map((item) => ({ value: item.id, label: item.name }))} aria-label={ui("记忆工作区")} disabled={roleLoading} />
            <span>{confirmed.filter((memory) => memory.enabled).length}{" " + ui("条已启用 ·") + " "}{candidates.length}{" " + ui("条待确认")}</span>
          </div>
          {error && <Alert className="memory-error" type="error" showIcon title={ui("操作失败")} description={error} action={<Button size="small" onClick={() => void load()}>{ui("重新加载")}</Button>} />}
          {loading && memories.length === 0 ? <Skeleton active paragraph={{ rows: 6 }} /> : (
            <Tabs
              defaultActiveKey="confirmed"
              items={[
                {
                  key: 'confirmed',
                  label: ui("项目说明"),
                  children: memoryList(confirmed, ui("暂无长期记忆")),
                },
                {
                  key: 'candidates',
                  label: ui`待确认 ${candidates.length}`,
                  children: memoryList(candidates, ui("暂无待确认记忆")),
                },
                { key: 'templates', label: ui("工作区任务模板"), children: workspace && <WorkspaceTaskTemplates
                  key={workspace.id} workspaceId={workspace.id} workspaceName={workspace.name}
                  templates={(snapshot.taskTemplates ?? []).filter((item) => item.workspaceId === workspace.id)}
                  onUse={(request) => onUseTemplate(workspace.id, request)} /> },
                { key: 'roles', label: ui("项目角色记忆"), children: (
                  <section className="workspace-task-template-content">
                    <Button loading={roleLoading} onClick={() => void openRoleMemory()}>{ui("项目角色记忆")}</Button>
                    {roleError && <Alert type="error" showIcon title={roleError} />}
                  </section>
                ) },
                { key: 'briefing', label: ui("工作区简报"), children: <WorkspaceBriefingPanel workspaceId={workspaceId} /> },
              ]}
            />
          )}
        </div>
      </div>
      {roles?.workspaceId === workspaceId && <RoleMemoryEditor workspaceId={workspaceId} revision={snapshot.authRevision}
        roles={roles.items} onClose={() => setRoles(undefined)} onOpenConversation={onOpenConversation} />}
      <Modal
        title={editorTarget === 'new' ? ui("新增长期记忆") : editorTarget?.status === 'candidate' ? ui("编辑候选记忆") : ui("编辑长期记忆")}
        open={Boolean(editorTarget)}
        onCancel={() => busyId !== 'editor' && setEditorTarget(null)}
        onOk={() => form.submit()}
        okText={ui("保存")}
        cancelText={ui("取消")}
        confirmLoading={busyId === 'editor'}
        destroyOnHidden
      >
        {editorError && <Alert className="memory-editor-error" type="error" showIcon title={ui("保存失败")} description={editorError} />}
        <Form form={form} layout="vertical" onFinish={(values) => void saveEditor(values)} requiredMark={false}>
          <Form.Item name="kind" label={ui("类型")} rules={[{ required: true, message: ui("请选择记忆类型") }]}>
            <Select options={WORKSPACE_MEMORY_KINDS.map((kind) => ({ value: kind, label: kindLabels[kind] }))} />
          </Form.Item>
          <Form.Item name="content" label={ui("内容")} rules={[{ required: true, whitespace: true, message: ui("请输入记忆内容") }, { max: 2000, message: ui("单条记忆不能超过 2000 个字符") }]}>
            <Input.TextArea autoSize={{ minRows: 4, maxRows: 10 }} maxLength={2000} showCount aria-label={ui("记忆内容")} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
