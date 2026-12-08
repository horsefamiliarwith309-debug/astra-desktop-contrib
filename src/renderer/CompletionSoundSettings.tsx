import { Select } from 'antd'
import { isCompletionSound, type CompletionSound } from '@shared/completion-sound'
import { ui } from '@shared/ui-language'

export function CompletionSoundSettings({
  value,
  onChange,
}: {
  value: CompletionSound
  onChange: (value: CompletionSound) => void
}) {
  return (
    <Select
      className="completion-sound-select"
      aria-label={ui("消息完成提示音")}
      value={value}
      options={[
        { value: 'off', label: ui("关闭") },
        { value: 'chime', label: ui("清脆提示") },
        { value: 'mellow', label: ui("柔和提示") },
      ]}
      onChange={(next) => {
        if (isCompletionSound(next)) onChange(next)
      }}
    />
  )
}
