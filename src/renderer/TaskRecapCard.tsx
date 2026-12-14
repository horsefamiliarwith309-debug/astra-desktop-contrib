import { Button, Dropdown } from 'antd'
import { ui, productText } from '@shared/ui-language'
import type { TaskRecap } from './task-recap'

export function TaskRecapCard({ recap, onDiff, onCheck, onArtifact }: {
  recap: TaskRecap
  onDiff?: (messageId: string) => void
  onCheck: (messageId: string, stepId: string) => void
  onArtifact: (messageId: string, attachmentId: string) => void
}) {
  const failed = recap.checks.filter((step) => step.status === 'failed' || (step.exitCode !== undefined && step.exitCode !== 0)).length
  const passed = recap.checks.filter((step) => step.exitCode === 0 && step.status !== 'failed').length
  const checks = recap.checks.map((step) => ({
    key: step.id,
    label: productText(step.title) + ' · ' + (step.status === 'failed' || (step.exitCode !== undefined && step.exitCode !== 0)
      ? ui("失败") : step.exitCode === 0 ? ui("通过") : ui("结果未确认")),
    onClick: () => onCheck(recap.sourceId, step.id),
  }))
  const artifacts = recap.artifacts.map(({ messageId, file }) => ({
    key: JSON.stringify([messageId, file.id]),
    label: file.name,
    onClick: () => onArtifact(messageId, file.id),
  }))
  return (
    <>
      {recap.changes && onDiff && <Button type="link" size="small" onClick={() => onDiff(recap.sourceId)}>
        {ui`审阅 ${recap.changes.fileCount} 个文件`}
      </Button>}
      {checks.length > 0 && <Dropdown trigger={['click']} menu={{ items: checks }}>
        <Button type="link" size="small" danger={failed > 0}>
          {failed ? ui`${failed} 项验证失败` : passed === checks.length ? ui`${passed} 项验证通过` : ui`${checks.length} 项验证 · 待确认`}
        </Button>
      </Dropdown>}
      {artifacts.length > 0 && <Dropdown trigger={['click']} menu={{ items: artifacts }}>
        <Button type="link" size="small">{ui`${artifacts.length} 项成果`}</Button>
      </Dropdown>}
    </>
  )
}
