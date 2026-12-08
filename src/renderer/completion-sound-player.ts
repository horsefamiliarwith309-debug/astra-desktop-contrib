import type { CompletionSound } from '@shared/completion-sound'

type AudibleCompletionSound = Exclude<CompletionSound, 'off'>

type SoundNote = {
  frequency: number
  offset: number
  duration: number
  volume: number
  type: OscillatorType
}

const SOUND_NOTES: Record<AudibleCompletionSound, SoundNote[]> = {
  chime: [
    { frequency: 659.25, offset: 0, duration: 0.2, volume: 0.12, type: 'sine' },
    { frequency: 987.77, offset: 0.16, duration: 0.32, volume: 0.1, type: 'sine' },
  ],
  mellow: [
    { frequency: 440, offset: 0, duration: 0.3, volume: 0.09, type: 'triangle' },
    { frequency: 554.37, offset: 0.12, duration: 0.4, volume: 0.07, type: 'triangle' },
  ],
}

export interface CompletionSoundPlayer {
  play(sound: CompletionSound): Promise<void>
}

export function createCompletionSoundPlayer(
  createContext: () => AudioContext = () => new AudioContext(),
): CompletionSoundPlayer {
  let context: AudioContext | undefined
  let nextStart = 0

  return {
    async play(sound) {
      if (sound === 'off') return
      context ??= createContext()
      if (context.state === 'suspended') await context.resume()
      if (context.state === 'closed') return

      const notes = SOUND_NOTES[sound]
      const start = Math.max(context.currentTime + 0.03, nextStart)
      for (const note of notes) {
        const noteStart = start + note.offset
        const noteEnd = noteStart + note.duration
        const oscillator = context.createOscillator()
        const gain = context.createGain()
        oscillator.type = note.type
        oscillator.frequency.setValueAtTime(note.frequency, noteStart)
        gain.gain.setValueAtTime(0.0001, noteStart)
        gain.gain.linearRampToValueAtTime(note.volume, noteStart + 0.015)
        gain.gain.exponentialRampToValueAtTime(0.0001, noteEnd)
        oscillator.connect(gain)
        gain.connect(context.destination)
        oscillator.onended = () => {
          oscillator.disconnect()
          gain.disconnect()
        }
        oscillator.start(noteStart)
        oscillator.stop(noteEnd)
        nextStart = Math.max(nextStart, noteEnd + 0.06)
      }
    },
  }
}
