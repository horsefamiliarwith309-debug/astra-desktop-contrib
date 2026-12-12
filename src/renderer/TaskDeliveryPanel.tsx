import { useRef, useState } from 'react'
import { Alert, Button, Checkbox, Popconfirm } from 'antd'
import type { TaskDelivery } from '@shared/types'
import { productText, ui } from '@shared/ui-language'
import { CodeBlock } from './CodeBlock'

export function TaskDeliveryPanel({ taskId }: { taskId: string }) {
  const [delivery, setDelivery] = useState<TaskDelivery>()
  const [selected, setSelected] = useState<string[]>([])
  const [diff, setDiff] = useState<{ id: string; text: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflicts, setConflicts] = useState<string[]>([])
  const [received, setReceived] = useState<number>()
  const running = useRef(false)
  const viewing = useRef(0)

  async function run(operation: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try { await operation() }
    catch (cause) {
      setError(productText((cause instanceof Error ? cause.message : String(cause)).replace(/^.*?: Error: /, '')))
    } finally {
      setBusy(false)
      running.current = false
    }
  }

  async function refresh() {
    viewing.current += 1
    setSelected([])
    setDiff(undefined)
    setDelivery(await window.astraDesktop.getTaskDelivery(taskId))
  }

  async function preview(id: string) {
    const request = ++viewing.current
    setError('')
    setDiff(undefined)
    try {
      const text = await window.astraDesktop.readTaskDeliveryDiff(taskId, id)
      if (request === viewing.current) setDiff({ id, text })
    } catch (cause) {
      if (request === viewing.current) setError(productText((cause instanceof Error ? cause.message : String(cause)).replace(/^.*?: Error: /, '')))
    }
  }

  return (
    <section className="task-delivery" aria-label={ui("接收子任务改动")}>
      <h3>{ui("接收子任务改动")}</h3>
      <Button className="task-delivery-inspect" loading={busy} onClick={() => void run(async () => {
        setConflicts([])
        setReceived(undefined)
        setDelivery(undefined)
        await refresh()
      })}>{delivery ? ui("刷新") : ui("审阅可接收提交")}</Button>
      {error && <Alert type="error" showIcon title={error} />}
      {received !== undefined && <Alert type="success" showIcon title={ui`已接收 ${received} 个提交。`} />}
      {conflicts.length > 0 && <Alert type="warning" showIcon title={ui("预检发现冲突，目标工作区未改动。")}
        description={<ul>{conflicts.map((file) => <li key={file}>{file}</li>)}</ul>} />}
      {delivery && (
        <>
          <dl className="task-delivery-details">
            <dt>{ui("来源分支")}</dt><dd>{delivery.sourceBranch}</dd>
            <dt>{ui("目标分支")}</dt><dd>{delivery.targetBranch} · {delivery.targetHead.slice(0, 8)}</dd>
            <dt>{ui("目标目录")}</dt><dd>{delivery.targetRoot}</dd>
          </dl>
          {(delivery.busy || delivery.dirty.length > 0) && <Alert type="warning" showIcon
            title={ui("目标工作区有未提交改动或正在执行 Git 操作。")}
            description={delivery.dirty.length > 0 && <ul>{delivery.dirty.map((file, index) => <li key={index}>{file}</li>)}</ul>} />}
          {delivery.commits.length === 0 && <p>{ui("此任务没有可接收的提交。请在子任务分支提交需要交付的改动后刷新。")}</p>}
          {delivery.commits.length > 0 && (
            <ul className="task-delivery-commits">
              {delivery.commits.map((commit) => (
                <li key={commit.id}>
                  <Checkbox
                    disabled={busy || commit.received || commit.merge}
                    checked={selected.includes(commit.id)}
                    onChange={(event) => setSelected((items) => event.target.checked ? [...items, commit.id] : items.filter((id) => id !== commit.id))}
                  >{commit.subject || commit.id.slice(0, 8)}</Checkbox>
                  <small>{commit.id.slice(0, 8)}{commit.received ? ` · ${ui("已接收")}`
                    : commit.merge ? ` · ${ui("合并提交不可单独接收")}` : ''}</small>
                  {!commit.merge && <Button type="link" onClick={() => void preview(commit.id)}>{ui("查看 Diff")}</Button>}
                  {diff?.id === commit.id && <CodeBlock code={diff.text} language="diff" />}
                </li>
              ))}
            </ul>
          )}
          <Popconfirm title={ui`将 ${selected.length} 个提交接收到 ${delivery.targetBranch}？`}
            okText={ui("确认接收")} cancelText={ui("取消")} onConfirm={() => run(async () => {
              const result = await window.astraDesktop.receiveTaskDelivery(taskId, { ...delivery, commits: selected })
              setConflicts(result.conflicts)
              if (!result.conflicts.length) {
                setReceived(result.count)
                await refresh()
              }
            })}>
            <Button type="primary" loading={busy} disabled={selected.length === 0 || delivery.dirty.length > 0 || delivery.busy}>{ui("接收所选提交")}</Button>
          </Popconfirm>
        </>
      )}
    </section>
  )
}
