import { Button, Tag } from 'antd'
import type { TaskRecap } from './task-recap'
import { productText, ui } from '@shared/ui-language'

export function TaskRecapCard({ recap, onDiff, onCheck, onArtifact }: {
  recap: TaskRecap
  onDiff: (messageId: string) => void
  onCheck: (messageId: string, stepId: string) => void
  onArtifact: (messageId: string, attachmentId: string) => void
}) {
  const outcome = recap.status === 'completed' ? ui("任务已完成")
    : recap.status === 'failed' ? ui("任务失败") : ui("任务已停止")
  const failed = recap.checks.some((step) => step.status === 'failed' || (step.exitCode !== undefined && step.exitCode !== 0))
  const passed = recap.checks.every((step) => step.exitCode === 0)
  return (
    <details className="task-recap">
      <summary>{ui("任务回顾")} <span>{outcome}</span></summary>
      <div className="task-recap-body">
        <section>
          <h4>{ui("文件改动")}</h4>
          {recap.changes?.fileCount ? (
            <>
              <Button size="small" type="link" onClick={() => onDiff(recap.sourceId)}>
                {ui`查看 ${recap.changes.fileCount} 个文件的改动`}
              </Button>
              <ul>{recap.changes.files.slice(0, 5).map((file) => (
                <li key={file.path}><Button size="small" type="link" title={file.path} onClick={() => onDiff(recap.sourceId)}>{file.path}</Button></li>
              ))}</ul>
            </>
          ) : <p>{ui("暂无文件改动记录")}</p>}
        </section>
        <section>
          <h4>{ui("验证记录")}</h4>
          {recap.checks.length ? (
            <>
              <Tag color={failed ? "error" : passed ? "success" : "default"}>{failed ? ui("有验证失败") : passed ? ui("已记录的验证均通过") : ui("验证结果未确认")}</Tag>
              <ul>{recap.checks.map((step) => (
                <li key={step.id}>
                  <Button size="small" type="link" onClick={() => onCheck(recap.sourceId, step.id)} title={step.detail}>
                    {productText(step.title)} · {step.status === 'failed' || (step.exitCode !== undefined && step.exitCode !== 0) ? ui("失败") : step.exitCode === 0 ? ui("通过") : ui("结果未确认")}
                  </Button>
                </li>
              ))}</ul>
            </>
          ) : <p>{ui("暂无验证记录")}</p>}
        </section>
        <section>
          <h4>{ui("已发布成果")}</h4>
          {recap.artifacts.length ? <ul>{recap.artifacts.map(({ file, messageId }) => (
            <li key={messageId + ':' + file.id}>
              <Button size="small" type="link" onClick={() => onArtifact(messageId, file.id)} title={file.name}>{file.name}</Button>
            </li>
          ))}</ul> : <p>{ui("暂无已发布成果")}</p>}
        </section>
      </div>
    </details>
  )
}
