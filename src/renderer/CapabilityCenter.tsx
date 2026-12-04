import { getUiLanguage, productText, ui } from '@shared/ui-language'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { App as AntApp } from 'antd'
import { Alert, Button, Drawer, Empty, Input, Popconfirm, Select, Switch, Table, Tabs, Tag, Tooltip } from 'antd'
import {
  ApiOutlined,
  ArrowLeftOutlined,
  DeleteOutlined,
  EditOutlined,
  ReloadOutlined,
  SafetyOutlined,
} from '@ant-design/icons'
import type { CapabilityCenterSnapshot, DesktopSnapshot, McpScope, McpServerInfo, McpTestResult, PermissionMode, SkillInfo } from '@shared/types'
import { VISIBLE_PERMISSION_MODES } from '@shared/types'
import { McpSetupWizard } from './McpSetupWizard'

type McpEditorState = {
  existing: McpServerInfo | null
  name: string
  scope: McpScope
  config: string
  enabled: boolean
}

const permissionOptions = VISIBLE_PERMISSION_MODES.map((mode) => ({ value: mode, label: permissionText(mode) }))
const defaultMcpConfig = '{\n  "command": "/absolute/path/to/mcp-server",\n  "args": []\n}'

function permissionText(mode: PermissionMode) {
  if (mode === 'prompt') return ui("每次询问")
  if (mode === 'auto') return ui("自动审批")
  return ui("跳过审批")
}

function serverKey(server: { name: string; scope: string }) {
  return `${server.scope}:${server.name}`
}

function formatTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? ui("时间未知") : date.toLocaleString(getUiLanguage(), { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function statusText(status: string) {
  if (status === 'completed' || status === 'success') return ui("成功")
  if (status === 'failed' || status === 'error') return ui("失败")
  if (status === 'running') return ui("运行中")
  return ui("未知")
}

function statusColor(status: string) {
  if (status === 'completed' || status === 'success') return 'success'
  if (status === 'failed' || status === 'error') return 'error'
  if (status === 'running') return 'processing'
  return 'default'
}

export function CapabilityCenter({
  snapshot,
  onBack,
  onRefreshSnapshot,
}: {
  snapshot: DesktopSnapshot
  onBack: () => void
  onRefreshSnapshot: () => Promise<unknown>
}) {
  const { message } = AntApp.useApp()
  const [capability, setCapability] = useState<CapabilityCenterSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [busyKey, setBusyKey] = useState('')
  const [editor, setEditor] = useState<McpEditorState | null>(null)
  const [wizard, setWizard] = useState<{ server: McpServerInfo | null } | null>(null)
  const [editorBusy, setEditorBusy] = useState(false)
  const [editorError, setEditorError] = useState('')
  const [permissionBusy, setPermissionBusy] = useState(false)
  const [expandedRows, setExpandedRows] = useState<string[]>([])

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setCapability(await window.astraDesktop.getCapabilityCenter())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const [testResults, setTestResults] = useState<Record<string, McpTestResult>>({})
  const mcpServers = capability?.mcpServers || []
  const importedPlugins = capability?.importedPlugins || []
  const importedAutomations = capability?.importedAutomations || []
  const enabledMcpCount = mcpServers.filter((server) => server.enabled).length
  const usablePluginCount = importedPlugins.filter((plugin) => plugin.status === 'builtin_equivalent' || plugin.status === 'ready').length
  const collaborationService = capability?.collaborationService

  const openEditor = useCallback((server?: McpServerInfo) => {
    setError('')
    setEditorError('')
    setEditor(server
      ? { existing: server, name: server.name, scope: server.scope, config: server.editableConfig, enabled: server.enabled }
      : { existing: null, name: '', scope: 'project', config: defaultMcpConfig, enabled: true })
  }, [])

  const saveEditor = useCallback(async () => {
    if (!editor || editorBusy || !editor.name.trim()) return
    setEditorBusy(true)
    setEditorError('')
    try {
      await window.astraDesktop.saveMcpServer({
        name: editor.name.trim(),
        scope: editor.scope,
        config: editor.config,
        enabled: editor.enabled,
      })
      setEditor(null)
      await refresh()
      message.success(ui("MCP 配置已保存"))
    } catch (cause) {
      setEditorError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setEditorBusy(false)
    }
  }, [editor, editorBusy, message, refresh])

  const toggleServer = useCallback(async (server: McpServerInfo, enabled: boolean) => {
    const key = serverKey(server)
    setBusyKey(key)
    setError('')
    try {
      const next = await window.astraDesktop.setMcpServerEnabled(server.name, server.scope, enabled)
      setCapability(next)
      await onRefreshSnapshot()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      await refresh()
    } finally {
      setBusyKey('')
    }
  }, [onRefreshSnapshot, refresh])

  const testServer = useCallback(async (server: McpServerInfo) => {
    const key = serverKey(server)
    setBusyKey(key)
    setError('')
    setExpandedRows((current) => current.includes(key) ? current : [...current, key])
    try {
      const result = await window.astraDesktop.testMcpServer(server.name, server.scope)
      setTestResults((current) => ({ ...current, [key]: result }))
      setCapability(await window.astraDesktop.getCapabilityCenter())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyKey('')
    }
  }, [])

  const removeServer = useCallback(async (server: McpServerInfo) => {
    const key = serverKey(server)
    setBusyKey(key)
    setError('')
    try {
      await window.astraDesktop.removeMcpServer(server.name, server.scope)
      setTestResults((current) => {
        const next = { ...current }
        delete next[key]
        return next
      })
      await refresh()
      message.success(ui("MCP 配置已移除"))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyKey('')
    }
  }, [message, refresh])

  const changePermission = useCallback(async (permissionMode: PermissionMode) => {
    setPermissionBusy(true)
    try {
      await window.astraDesktop.updateSettings({ permissionMode })
      await Promise.all([onRefreshSnapshot(), refresh()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setPermissionBusy(false)
    }
  }, [onRefreshSnapshot, refresh])

  const retryCollaboration = useCallback(async () => {
    setBusyKey('collaboration-service')
    setError('')
    try {
      const next = await window.astraDesktop.retryCollaborationService()
      setCapability(next)
      message.success(ui("协作服务已恢复"))
    } catch {
      await refresh()
    } finally {
      setBusyKey('')
    }
  }, [message, refresh])

  const loadErrors = useMemo(() => [
    capability?.mcpError ? `MCP：${capability.mcpError}` : '',
    capability?.skillError ? `Skill：${capability.skillError}` : '',
    capability?.auditError ? ui`权限日志：${capability.auditError}` : '',
    capability?.resourceError ? ui`导入资源：${capability.resourceError}` : '',
  ].filter(Boolean), [capability])

  const mcpColumns = [
    {
      title: ui("连接器"),
      dataIndex: 'name',
      key: 'name',
      render: (_value: string, server: McpServerInfo) => (
        <div className="capability-name-column">
          <strong>{server.name}</strong>
          <span>{server.scope === 'user' ? ui("用户级") : ui("项目级")} · {server.transport}</span>
        </div>
      ),
    },
    {
      title: ui("凭据"),
      dataIndex: 'credentialsConfigured',
      key: 'credentialsConfigured',
      width: 110,
      render: (configured: boolean, server: McpServerInfo) => server.configurationRequired
        ? <Tag color="warning">{ui("待配置")}</Tag>
        : <Tag>{configured ? ui("已配置") : ui("未配置")}</Tag>,
    },
    {
      title: ui("加载"),
      dataIndex: 'enabled',
      key: 'enabled',
      width: 110,
      render: (_value: boolean, server: McpServerInfo) => (
        <Tooltip title={server.configurationRequired ? ui("请先编辑并补充有效配置") : server.enabled ? ui("停用连接器") : ui("启用连接器")}>
          <Switch
            checked={server.enabled}
            disabled={server.configurationRequired}
            loading={busyKey === serverKey(server)}
            onChange={(checked) => void toggleServer(server, checked)}
            aria-label={`${server.enabled ? ui("停用") : ui("启用")} ${server.name}`}
          />
        </Tooltip>
      ),
    },
    {
      title: ui("操作"),
      key: 'actions',
      width: 246,
      render: (_value: unknown, server: McpServerInfo) => (
        <div className="capability-row-actions">
          <Button type="text" size="small" loading={busyKey === serverKey(server)} onClick={() => void testServer(server)}>{ui("工具/测试")}</Button>
          <Button type="text" size="small" icon={<EditOutlined />} aria-label={ui`配置 ${server.name}`} onClick={() => setWizard({ server })}>{ui("向导")}</Button>
          <Button type="text" size="small" aria-label={ui`JSON 编辑 ${server.name}`} onClick={() => openEditor(server)}>JSON</Button>
          <Popconfirm
            title={ui`移除 ${server.name}？`}
            description={ui("只移除 MCP 配置，不删除已安装的软件。")}
            okText={ui("移除")}
            cancelText={ui("取消")}
            okButtonProps={{ danger: true }}
            onConfirm={() => void removeServer(server)}
          >
            <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={ui`移除 ${server.name}`} />
          </Popconfirm>
        </div>
      ),
    },
  ]

  const skillColumns = [
    { title: 'Skill', dataIndex: 'name', key: 'name', render: (value: string, skill: SkillInfo) => (
      <div className="capability-name-column">
        <strong>{value}</strong>
        <span>v{skill.version} · {skill.source}</span>
      </div>
    ) },
    { title: ui("状态"), dataIndex: 'status', key: 'status', width: 90, render: (status: string) => <Tag>{status}</Tag> },
    { title: ui("能力入口"), key: 'surface', width: 110, render: () => <Tag>{ui("单入口指令")}</Tag> },
    { title: ui("描述"), dataIndex: 'description', key: 'description', ellipsis: true },
  ]

  const pluginColumns = [
    { title: ui("插件"), dataIndex: 'id', key: 'id', ellipsis: true, render: (_value: unknown, plugin: typeof importedPlugins[number]) => (
      <div className="capability-name-column"><strong>{plugin.id}</strong><span>{plugin.version || ui("版本未知")}</span></div>
    ) },
    { title: ui("来源状态"), key: 'enabled', width: 100, render: (_value: unknown, plugin: typeof importedPlugins[number]) => <Tag>{plugin.enabled ? ui("Codex 已启用") : ui("Codex 已停用")}</Tag> },
    { title: ui("Astra 兼容性"), key: 'status', width: 130, render: (_value: unknown, plugin: typeof importedPlugins[number]) => (
      <Tag color={plugin.status === 'ready' || plugin.status === 'builtin_equivalent' ? 'success' : plugin.status === 'needs_setup' ? 'warning' : plugin.status === 'partial' ? 'processing' : 'default'}>
        {plugin.status === 'ready' ? ui("可迁移") : plugin.status === 'needs_setup' ? ui("待配置") : plugin.status === 'partial' ? ui("部分可用") : plugin.status === 'builtin_equivalent' ? ui("内置能力覆盖") : ui("无法迁移")}
      </Tag>
    ) },
    { title: ui("说明"), dataIndex: 'detail', key: 'detail', ellipsis: true },
  ]

  const automationColumns = [
    { title: ui("任务"), dataIndex: 'name', key: 'name', ellipsis: true },
    { title: ui("计划"), dataIndex: 'schedule', key: 'schedule', width: 280, ellipsis: true },
    { title: ui("状态"), key: 'status', width: 110, render: () => <Tag color="warning">{ui("仅保留")}</Tag> },
    { title: ui("说明"), dataIndex: 'detail', key: 'detail', ellipsis: true },
  ]

  const operationColumns = [
    { title: ui("时间"), dataIndex: 'createdAt', key: 'createdAt', width: 96, render: formatTime },
    { title: ui("来源"), dataIndex: 'source', key: 'source', width: 150, ellipsis: true },
    { title: ui("操作"), dataIndex: 'action', key: 'action', width: 130 },
    { title: ui("状态"), dataIndex: 'status', key: 'status', width: 82, render: (status: string) => <Tag color={statusColor(status)}>{statusText(status)}</Tag> },
    { title: ui("详情"), dataIndex: 'detail', key: 'detail', ellipsis: true },
  ]

  const callLogColumns = [
    { title: ui("时间"), dataIndex: 'startedAt', key: 'startedAt', width: 96, render: formatTime },
    { title: ui("来源"), dataIndex: 'source', key: 'source', width: 130, ellipsis: true },
    { title: ui("工具"), dataIndex: 'tool', key: 'tool', ellipsis: true },
    { title: ui("状态"), dataIndex: 'status', key: 'status', width: 82, render: (status: string) => <Tag color={statusColor(status)}>{statusText(status)}</Tag> },
    { title: ui("失败原因"), dataIndex: 'failureReason', key: 'failureReason', ellipsis: true },
    { title: ui("会话"), dataIndex: 'conversationTitle', key: 'conversationTitle', ellipsis: true },
  ]

  const auditColumns = [
    { title: ui("时间"), dataIndex: 'createdAt', key: 'createdAt', width: 110, render: formatTime },
    { title: ui("审批事件"), dataIndex: 'summary', key: 'summary', ellipsis: true },
  ]

  return (
    <div className="capability-view">
      <header className="main-header import-header">
        <div className="header-title">
          <Button type="text" icon={<ArrowLeftOutlined />} aria-label={ui("返回聊天")} onClick={onBack} />
          <div><h1>{ui("能力中心")}</h1><div className="header-subtitle">{ui("Skill · MCP · 权限 · 日志")}</div></div>
        </div>
        <div className="header-actions">
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void refresh()}>{ui("刷新")}</Button>
          <Button icon={<ApiOutlined />} onClick={() => openEditor()}>{ui("JSON 添加")}</Button>
          <Button type="primary" onClick={() => setWizard({ server: null })}>{ui("添加 MCP")}</Button>
        </div>
      </header>
      <div className="capability-scroll">
        <div className="capability-content">
          <section className="capability-summary" aria-label={ui("能力概览")}>
            <div><span>MCP</span><strong>{enabledMcpCount}/{mcpServers.length}{" " + ui("已加载")}</strong></div>
            <div><span>Skill</span><strong>{capability?.skills.length ?? 0}{" " + ui("个可用")}</strong></div>
            <div><span>{ui("Codex 插件")}</span><strong>{usablePluginCount}/{importedPlugins.length}{" " + ui("可用或覆盖")}</strong></div>
            <div><span>{ui("定时任务")}</span><strong>{importedAutomations.length}{" " + ui("个已保留")}</strong></div>
            <div><span>{ui("协作服务")}</span><strong>{!collaborationService ? ui("读取中") : collaborationService.state === 'running' ? ui("正常") : collaborationService.state === 'starting' ? ui("启动中") : ui("异常")}</strong></div>
          </section>

          {collaborationService && collaborationService.state !== 'running' && (
            <Alert
              className="capability-alert"
              type={collaborationService.state === 'starting' ? 'info' : 'error'}
              showIcon
              title={collaborationService.state === 'starting' ? ui("协作服务正在启动") : ui("协作服务不可用")}
              description={productText(collaborationService.detail)}
              action={(
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  aria-label={ui("重试协作服务")}
                  loading={busyKey === 'collaboration-service'}
                  onClick={() => void retryCollaboration()}
                >{ui("重试")}</Button>
              )}
            />
          )}

          {(error || loadErrors.length > 0) && (
            <Alert
              className="capability-alert"
              type="error"
              showIcon
              title={ui("部分能力信息读取失败")}
              description={[error, ...loadErrors].filter(Boolean).join('\n')}
            />
          )}

          {Boolean(capability?.resourceActivation?.warnings.length) && (
            <Alert
              className="capability-alert"
              type="warning"
              showIcon
              title={ui("部分导入资源需要处理")}
              description={<ul className="capability-warning-list">{capability?.resourceActivation?.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
            />
          )}

          <Tabs
            defaultActiveKey="mcp"
            items={[
              {
                key: 'mcp',
                label: 'MCP',
                children: (
                  <section className="capability-panel">
                    <div className="capability-panel-heading">
                      <h2>{ui("通用 MCP")}</h2>
                      <span>{ui("配置在新建对话加载")}</span>
                    </div>
                    <Table<McpServerInfo>
                      rowKey={serverKey}
                      columns={mcpColumns}
                      dataSource={mcpServers}
                      loading={loading}
                      size="small"
                      pagination={false}
                      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("暂无 MCP 连接器")} /> }}
                      expandable={{
                        expandedRowKeys: expandedRows,
                        onExpandedRowsChange: (keys) => setExpandedRows(keys.map(String)),
                        expandedRowRender: (server) => {
                          const result = testResults[serverKey(server)]
                          if (!result) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("尚未读取工具清单")} />
                          if (!result.ok) return <Alert type="error" showIcon title={ui("连接失败")} description={productText(result.detail)} />
                          return result.tools.length === 0
                            ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("连接成功，服务未声明工具")} />
                            : (
                              <ul className="capability-tool-list">
                                {result.tools.map((tool) => (
                                  <li key={tool.name}>
                                    <strong>{tool.name}</strong>
                                    <span>{tool.description || ui("无描述")}</span>
                                  </li>
                                ))}
                              </ul>
                            )
                        },
                      }}
                    />
                  </section>
                ),
              },
              {
                key: 'skills',
                label: 'Skills',
                children: (
                  <section className="capability-panel">
                    <div className="capability-panel-heading">
                      <h2>{ui("技能")}</h2>
                      <span>{ui("全局 Skill 全局可用，工作区 Skill 仅在对应工作区可见")}</span>
                    </div>
                    <Table<SkillInfo>
                      rowKey="id"
                      columns={skillColumns}
                      dataSource={capability?.skills || []}
                      loading={loading}
                      size="small"
                      pagination={false}
                      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("暂无可见 Skill")} /> }}
                    />
                  </section>
                ),
              },
              {
                key: 'plugins',
                label: ui("插件"),
                children: (
                  <section className="capability-panel">
                    <div className="capability-panel-heading">
                      <h2>{ui("Codex 插件兼容性")}</h2>
                      <span>{ui("只展示可真实覆盖或明确不可迁移的资源")}</span>
                    </div>
                    <Table
                      rowKey="id"
                      columns={pluginColumns}
                      dataSource={importedPlugins}
                      loading={loading}
                      size="small"
                      scroll={{ x: 760 }}
                      pagination={false}
                      expandable={{
                        expandedRowRender: (plugin) => (
                          <ul className="capability-tool-list">
                            {(plugin.checks || []).map((check, index) => (
                              <li key={`${check.capability}:${index}`}><strong>{check.capability} · {check.status}</strong><span>{productText(check.detail)}</span></li>
                            ))}
                          </ul>
                        ),
                        rowExpandable: (plugin) => Boolean(plugin.checks?.length),
                      }}
                      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("暂无导入插件")} /> }}
                    />
                  </section>
                ),
              },
              {
                key: 'automations',
                label: ui("自动化"),
                children: (
                  <section className="capability-panel">
                    <div className="capability-panel-heading">
                      <h2>{ui("Codex 定时任务")}</h2>
                      <span>{ui("提示词与计划已保留，不自动执行")}</span>
                    </div>
                    <Table
                      rowKey="id"
                      columns={automationColumns}
                      dataSource={importedAutomations}
                      loading={loading}
                      size="small"
                      pagination={false}
                      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("暂无导入定时任务")} /> }}
                    />
                  </section>
                ),
              },
              {
                key: 'permissions',
                label: ui("权限与日志"),
                children: (
                  <section className="capability-panel">
                    <div className="capability-panel-heading">
                      <h2>{ui("权限")}</h2>
                      <span>{ui("作用于新建 Astra 任务")}</span>
                    </div>
                    <div className="capability-permission">
                      <SafetyOutlined />
                      <Select<PermissionMode>
                        value={snapshot.settings.permissionMode}
                        options={permissionOptions}
                        loading={permissionBusy}
                        disabled={permissionBusy}
                        onChange={(value) => void changePermission(value)}
                        aria-label={ui("全局工具权限")}
                      />
                      {snapshot.settings.permissionMode === 'bypass' && <Tag color="warning">{ui("跳过审批")}</Tag>}
                    </div>
                    <Alert
                      className="capability-alert"
                      type="info"
                      showIcon
                      title={ui("Skill、MCP 与内置工具共用全局审批策略")}
                      description={ui("Codex Skill 会自动注册到 Astra 自有目录；MCP 凭据不会导入，需在连接器中手动补充。Codex 内置插件与定时调度依赖专有运行时，不会伪装成已启用。")}
                    />
                  </section>
                ),
              },
            ]}
          />

          <div className="capability-log-layout">
            <section className="capability-log-panel">
              <div className="capability-panel-heading">
                <h2>{ui("操作日志")}</h2>
                <span>{capability?.operationLogs.length ?? 0}{" " + ui("条")}</span>
              </div>
              <Table
                rowKey="id"
                size="small"
                columns={operationColumns}
                dataSource={capability?.operationLogs || []}
                loading={loading}
                pagination={{ pageSize: 5, hideOnSinglePage: true }}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("暂无操作日志")} /> }}
              />
            </section>
            <section className="capability-log-panel">
              <div className="capability-panel-heading">
                <h2>{ui("工具调用")}</h2>
                <span>{capability?.callLogs.length ?? 0}{" " + ui("条")}</span>
              </div>
              <Table
                rowKey="id"
                size="small"
                columns={callLogColumns}
                dataSource={capability?.callLogs || []}
                loading={loading}
                pagination={{ pageSize: 5, hideOnSinglePage: true }}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("暂无工具调用")} /> }}
              />
            </section>
          </div>

          <section className="capability-log-panel">
            <div className="capability-panel-heading">
              <h2>{ui("审批日志")}</h2>
              <span>{capability?.permissionAudit.length ?? 0}{" " + ui("条")}</span>
            </div>
            <Table
              rowKey="id"
              size="small"
              columns={auditColumns}
              dataSource={capability?.permissionAudit || []}
              loading={loading}
              pagination={{ pageSize: 5, hideOnSinglePage: true }}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("暂无审批事件")} /> }}
            />
          </section>
        </div>
      </div>

      <Drawer
        title={editor?.existing ? ui("更新 MCP 配置") : ui("添加 MCP 配置")}
        open={Boolean(editor)}
        onClose={() => !editorBusy && setEditor(null)}
        size={440}
        destroyOnHidden
        footer={
          <div className="capability-drawer-footer">
            <Button onClick={() => setEditor(null)} disabled={editorBusy}>{ui("取消")}</Button>
            <Button type="primary" loading={editorBusy} disabled={!editor?.name.trim() || !editor?.config.trim()} onClick={() => void saveEditor()}>{ui("保存")}</Button>
          </div>
        }
      >
        {editor && (
          <div className="capability-editor">
            {editorError && <Alert className="capability-alert" type="error" showIcon title={ui("保存失败")} description={editorError} />}
            <label>{ui("名称")}<Input
                value={editor.name}
                disabled={Boolean(editor.existing) || editorBusy}
                maxLength={64}
                onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                aria-label={ui("MCP 名称")}
              />
            </label>
            <label>{ui("范围")}<Select<McpScope>
                value={editor.scope}
                disabled={Boolean(editor.existing) || editorBusy}
                options={[{ label: ui("项目级"), value: 'project' }, { label: ui("用户级"), value: 'user' }]}
                onChange={(scope) => setEditor({ ...editor, scope })}
                aria-label={ui("MCP 配置范围")}
              />
            </label>
            <div>
              <span>{ui("新建对话加载")}</span>
              <Switch checked={editor.enabled} disabled={editorBusy} onChange={(enabled) => setEditor({ ...editor, enabled })} aria-label={ui("新建对话加载此 MCP")} />
            </div>
            <label>{ui("JSON 配置")}<Input.TextArea
                value={editor.config}
                autoSize={{ minRows: 7, maxRows: 14 }}
                disabled={editorBusy}
                onChange={(event) => setEditor({ ...editor, config: event.target.value })}
                aria-label={ui("MCP JSON 配置")}
              />
            </label>
            <p>{ui("敏感字段使用占位符回填，保存后仅在列表中显示“已配置”。")}</p>
          </div>
        )}
      </Drawer>
      <McpSetupWizard
        server={wizard?.server || null}
        open={Boolean(wizard)}
        onClose={() => setWizard(null)}
        onSaved={async (next) => {
          setCapability(next)
          await onRefreshSnapshot()
        }}
      />
    </div>
  )
}
