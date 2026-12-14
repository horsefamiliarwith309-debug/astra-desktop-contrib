import { useEffect, useState } from 'react'
import { Alert, Empty, Table, Tabs, Tag } from 'antd'
import type { CapabilityCenterSnapshot } from '@shared/types'
import { productText, ui } from '@shared/ui-language'

export function ImportedCodexResources() {
  const [data, setData] = useState<CapabilityCenterSnapshot>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void window.astraDesktop.getCapabilityCenter().then((snapshot) => {
      if (active) setData(snapshot)
    }, (cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : String(cause))
    })
    return () => { active = false }
  }, [])

  if (error) return <Alert type="error" showIcon title={productText(error)} />
  const importedPlugins = data?.importedPlugins ?? []
  const importedAutomations = data?.importedAutomations ?? []
  const loading = !data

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

  return <Tabs items={[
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
            scroll={{ x: 640 }}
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
            scroll={{ x: 640 }}
            loading={loading}
            size="small"
            pagination={false}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ui("暂无导入定时任务")} /> }}
          />
        </section>
      ),
    },
  ]} />
}
