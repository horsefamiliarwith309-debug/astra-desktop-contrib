import { useState } from 'react'
import { Alert, Button, Drawer, Input, Popconfirm, Select, Space } from 'antd'
import type { WorkspaceTaskTemplate, WorkspaceTaskTemplateInput } from '@shared/types'
import { productText, ui } from '@shared/ui-language'

const EMPTY_TEMPLATE: WorkspaceTaskTemplateInput = { name: '', steps: '', roles: '', access: 'read-only', deliverables: '' }
const placeholder = /\{\{([\p{L}\p{N}_-]+)\}\}/gu

function templateRequest(template: WorkspaceTaskTemplateInput) {
  return [
    ui`任务：${template.name}`,
    ui`执行步骤：\n${template.steps}`,
    template.roles && ui`角色分工：\n${template.roles}`,
    template.access === 'read-only' ? ui("读写范围：只读取工作区。") : ui("读写范围：按当前会话权限修改工作区。"),
    template.deliverables && ui`交付要求：\n${template.deliverables}`,
  ].filter(Boolean).join('\n\n')
}

export function WorkspaceTaskTemplates({ workspaceId, workspaceName, templates, onClose, onUse }: {
  workspaceId: string
  workspaceName: string
  templates: WorkspaceTaskTemplate[]
  onClose?: () => void
  onUse: (request: string) => void
}) {
  const [selection, setSelection] = useState<{ id: string | null; mode: 'edit' | 'use' } | null>(null)
  const [draft, setDraft] = useState(EMPTY_TEMPLATE)
  const [values, setValues] = useState(new Map<string, string>())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = templateRequest(draft)
  const variables = [...new Set([...request.matchAll(placeholder)].map((match) => match[1]))]
  const resolved = request.replace(placeholder, (token, name: string) => values.get(name)?.trim() || token)
  const setField = <Field extends keyof WorkspaceTaskTemplateInput>(field: Field, value: WorkspaceTaskTemplateInput[Field]) =>
    setDraft((current) => ({ ...current, [field]: value }))

  function open(mode: 'edit' | 'use', template?: WorkspaceTaskTemplate) {
    setDraft(template ?? EMPTY_TEMPLATE)
    setValues(new Map())
    setError('')
    setSelection({ id: template?.id ?? null, mode })
  }

  async function mutate(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
      setSelection(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const content = (
      <div className="workspace-task-template-content">
        <p>{workspaceName}</p>
        {error && <Alert type="error" showIcon title={productText(error)} />}
        {!selection ? (
          <>
            <Button type="primary" onClick={() => open('edit')}>{ui("新建任务模板")}</Button>
            {templates.length === 0 && <p>{ui("还没有任务模板。")}</p>}
            {templates.map((template) => (
              <div className="workspace-task-template-row" key={template.id}>
                <strong>{template.name}</strong>
                <Space wrap>
                  <Button onClick={() => open('use', template)}>{ui("使用模板")}</Button>
                  <Button onClick={() => open('edit', template)}>{ui("编辑")}</Button>
                  <Popconfirm title={ui`删除模板 ${template.name}？`} onConfirm={() => mutate(() =>
                    window.astraDesktop.deleteTaskTemplate(workspaceId, template.id))}>
                    <Button danger loading={busy}>{ui("删除")}</Button>
                  </Popconfirm>
                </Space>
              </div>
            ))}
          </>
        ) : selection.mode === 'edit' ? (
          <>
            <label>{ui("模板名称")}<Input maxLength={80} value={draft.name} onChange={(event) => setField('name', event.target.value)} /></label>
            <label>{ui("执行步骤")}<Input.TextArea rows={4} maxLength={4000} value={draft.steps} onChange={(event) => setField('steps', event.target.value)} /></label>
            <p>{ui("用 {{变量名}} 表示运行前需要填写的内容。")}</p>
            <label>{ui("角色分工")}<Input.TextArea rows={2} maxLength={1000} value={draft.roles} onChange={(event) => setField('roles', event.target.value)} /></label>
            <label>{ui("读写范围")}<Select aria-label={ui("读写范围")} value={draft.access} onChange={(access) => setField('access', access)} options={[
              { value: 'read-only', label: ui("只读") }, { value: 'workspace', label: ui("按会话权限修改") },
            ]} /></label>
            <label>{ui("交付要求")}<Input.TextArea rows={2} maxLength={1000} value={draft.deliverables} onChange={(event) => setField('deliverables', event.target.value)} /></label>
            <Space wrap>
              <Button type="primary" loading={busy} disabled={!draft.name.trim() || !draft.steps.trim()}
                onClick={() => void mutate(() => window.astraDesktop.saveTaskTemplate(workspaceId, selection.id, draft))}>{ui("保存")}</Button>
              <Button disabled={busy} onClick={() => setSelection(null)}>{ui("取消")}</Button>
            </Space>
          </>
        ) : (
          <>
            {variables.map((name) => <label key={name}>{name}<Input value={values.get(name) ?? ''} maxLength={2000}
              onChange={(event) => {
                const value = event.target.value
                setValues((current) => new Map(current).set(name, value))
              }} /></label>)}
            <label>{ui("任务预览")}<Input.TextArea rows={10} readOnly value={resolved} /></label>
            <Space wrap>
              <Button type="primary" disabled={variables.some((name) => !values.get(name)?.trim())} onClick={() => onUse(resolved)}>{ui("加入草稿")}</Button>
              <Button onClick={() => setSelection(null)}>{ui("取消")}</Button>
            </Space>
          </>
        )}
      </div>
  )
  return onClose ? (
    <Drawer open title={ui("工作区任务模板")} onClose={onClose} size="min(520px, 100vw)" className="workspace-task-templates">
      {content}
    </Drawer>
  ) : content
}
