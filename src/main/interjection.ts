import type { SendMessageMode } from '@shared/types'

export function interjectionIntent(text: string, mode: SendMessageMode): 'queue' | 'stop' | 'redirect' | 'replace' {
  if (mode === 'queue') return 'queue'
  if (mode === 'replace') return 'replace'
  if (mode === 'redirect') return 'redirect'
  const input = text.trim()
  if (/^(?:请)?(?:立即)?(?:停下|停止|停止当前任务|别做了|取消当前任务)[。！!\s]*$|^(?:please\s+)?(?:stop|stop now|cancel the current task)[.!\s]*$/iu.test(input)) return 'stop'
  if (/^(?:请)?(?:立即)?(?:改为|改做|换成|切换到)|^(?:please\s+)?(?:switch to|change direction to)\s/iu.test(input)) return 'redirect'
  if (/^(?:请)?(?:停止当前任务[，、。,:：\s]*|另开一个任务[，、。,:：\s]*|新任务[:：])\s*\S|^(?:please\s+)?(?:new task\s*:|stop and)\s+\S/iu.test(input)) return 'replace'
  return 'queue'
}
