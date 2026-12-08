export const COMPLETION_SOUNDS = ['off', 'chime', 'mellow'] as const

export type CompletionSound = (typeof COMPLETION_SOUNDS)[number]

export const DEFAULT_COMPLETION_SOUND: CompletionSound = 'chime'

export function isCompletionSound(value: unknown): value is CompletionSound {
  return typeof value === 'string' && (COMPLETION_SOUNDS as readonly string[]).includes(value)
}

export function normalizeCompletionSound(value: unknown): CompletionSound {
  return isCompletionSound(value) ? value : DEFAULT_COMPLETION_SOUND
}
