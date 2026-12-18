import { describe, expect, it, vi } from 'vitest'
import type { ChatMessage, DesktopSnapshot } from '../src/shared/types'
import { DEFAULT_COMPLETION_SOUND, isCompletionSound, normalizeCompletionSound } from '../src/shared/completion-sound'
import { observeMessageCompletions } from '../src/renderer/message-completion'
import { observeTaskCompletions } from '../src/renderer/task-completion'
import { createCompletionSoundPlayer } from '../src/renderer/completion-sound-player'

const now = '2026-12-08T10:00:00.000Z'

function message(id: string, role: ChatMessage['role'], status?: ChatMessage['status']): ChatMessage {
  return { id, role, text: id, createdAt: now, status, tools: [] }
}

function snapshot(
  messages: ChatMessage[],
  running = false,
  authRevision = 1,
  taskResult?: 'completed' | 'failed' | 'interrupted',
): DesktopSnapshot {
  return {
    authRevision,
    runningConversationIds: running ? ['chat'] : [],
    conversations: [{
      id: 'chat', workspaceId: 'workspace', title: 'Test', model: 'test',
      messages, createdAt: now, updatedAt: now,
      taskInboxResult: taskResult ? { status: taskResult, createdAt: now } : undefined,
    }],
    settings: { activeConversationId: 'chat' },
  } as DesktopSnapshot
}

describe('message completion preferences', () => {
  it('defaults to an audible sound and accepts only supported options', () => {
    expect(DEFAULT_COMPLETION_SOUND).toBe('chime')
    expect(normalizeCompletionSound(undefined)).toBe('chime')
    expect(normalizeCompletionSound('off')).toBe('off')
    expect(normalizeCompletionSound('mellow')).toBe('mellow')
    expect(normalizeCompletionSound('unknown')).toBe('chime')
    expect(isCompletionSound('constructor')).toBe(false)
  })
})

describe('message completion boundary', () => {
  it('does not announce messages loaded from history', () => {
    const observed = observeMessageCompletions(null, snapshot([message('old', 'assistant', 'completed')]))
    expect(observed.completedMessageKeys).toEqual([])
  })

  it('announces a streaming reply exactly once across repeated snapshots', () => {
    const initial = observeMessageCompletions(null, snapshot([message('answer', 'assistant', 'streaming')], true))
    const completed = observeMessageCompletions(initial.state, snapshot([message('answer', 'assistant', 'completed')]))
    expect(completed.completedMessageKeys).toHaveLength(1)
    expect(observeMessageCompletions(completed.state, snapshot([message('answer', 'assistant', 'completed')])).completedMessageKeys).toEqual([])
    expect(observeMessageCompletions(completed.state, snapshot([message('answer', 'assistant', 'completed')], false, 2)).completedMessageKeys).toEqual([])
  })

  it('announces a newly visible final reply when its conversation was running', () => {
    const initial = observeMessageCompletions(null, snapshot([], true))
    const completed = observeMessageCompletions(initial.state, snapshot([message('answer', 'assistant', 'completed')]))
    expect(completed.completedMessageKeys).toHaveLength(1)
  })

  it('does not announce stopped, interrupted, or failed replies', () => {
    const initial = observeMessageCompletions(null, snapshot([message('answer', 'assistant', 'streaming')], true))
    for (const status of ['interrupted', 'failed'] as const) {
      const observed = observeMessageCompletions(initial.state, snapshot([message('answer', 'assistant', status)]))
      expect(observed.completedMessageKeys).toEqual([])
    }
  })

  it('announces each consecutive reply once without replaying earlier replies', () => {
    const firstStart = observeMessageCompletions(null, snapshot([message('one', 'assistant', 'streaming')], true))
    const firstDone = observeMessageCompletions(firstStart.state, snapshot([message('one', 'assistant', 'completed')]))
    const secondStart = observeMessageCompletions(firstDone.state, snapshot([
      message('one', 'assistant', 'completed'), message('two', 'assistant', 'streaming'),
    ], true))
    expect(secondStart.completedMessageKeys).toEqual([])
    const secondDone = observeMessageCompletions(secondStart.state, snapshot([
      message('one', 'assistant', 'completed'), message('two', 'assistant', 'completed'),
    ]))
    expect(secondDone.completedMessageKeys).toHaveLength(1)
  })
})

describe('task completion sound boundary', () => {
  it('announces a background task when it stops running without requiring its messages', () => {
    const running = observeTaskCompletions(null, snapshot([], true))
    const completed = observeTaskCompletions(running.state, snapshot([], false, 1, 'completed'))
    expect(completed.completedConversationIds).toEqual(['chat'])
  })

  it('announces only once across repeated snapshots and multiple completed messages', () => {
    const running = observeTaskCompletions(null, snapshot([message('answer', 'assistant', 'streaming')], true))
    const final = snapshot([
      message('answer', 'assistant', 'completed'),
      message('follow-up', 'assistant', 'completed'),
    ], false, 1, 'completed')
    const completed = observeTaskCompletions(running.state, final)
    expect(completed.completedConversationIds).toEqual(['chat'])
    expect(observeTaskCompletions(completed.state, final).completedConversationIds).toEqual([])
  })

  it('does not announce initial history or an auth revision reset', () => {
    expect(observeTaskCompletions(null, snapshot([], false, 1, 'completed')).completedConversationIds).toEqual([])
    const running = observeTaskCompletions(null, snapshot([], true))
    expect(observeTaskCompletions(running.state, snapshot([], false, 2, 'completed')).completedConversationIds).toEqual([])
  })

  it('does not announce failed or interrupted tasks as completions', () => {
    const running = observeTaskCompletions(null, snapshot([], true))
    for (const taskResult of ['failed', 'interrupted'] as const) {
      const observed = observeTaskCompletions(running.state, snapshot([], false, 1, taskResult))
      expect(observed.completedConversationIds).toEqual([])
    }
  })

  it('announces each new run of the same conversation once', () => {
    const firstRunning = observeTaskCompletions(null, snapshot([], true))
    const firstDone = observeTaskCompletions(firstRunning.state, snapshot([], false, 1, 'completed'))
    expect(firstDone.completedConversationIds).toEqual(['chat'])
    const secondRunning = observeTaskCompletions(firstDone.state, snapshot([], true, 1, 'completed'))
    expect(secondRunning.completedConversationIds).toEqual([])
    const secondDone = observeTaskCompletions(secondRunning.state, snapshot([], false, 1, 'completed'))
    expect(secondDone.completedConversationIds).toEqual(['chat'])
  })
})

describe('completion sound player', () => {
  function fakeContext(state: AudioContextState = 'running') {
    const starts: number[] = []
    const stops: number[] = []
    const frequencies: number[] = []
    const types: OscillatorType[] = []
    const resume = vi.fn(async () => { context.state = 'running' })
    const context = {
      state,
      currentTime: 1,
      destination: {},
      resume,
      createOscillator: () => {
        const oscillator = {
          type: 'sine' as OscillatorType,
          frequency: { setValueAtTime: (value: number) => { frequencies.push(value) } },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: (value: number) => { starts.push(value) },
          stop: (value: number) => { stops.push(value) },
        }
        return oscillator
      },
      createGain: () => ({
        gain: {
          setValueAtTime: vi.fn(),
          linearRampToValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      }),
    }
    return { context: context as unknown as AudioContext, starts, stops, frequencies, types, resume }
  }

  it('does not create an audio context when sound is off', async () => {
    const factory = vi.fn(() => fakeContext().context)
    const player = createCompletionSoundPlayer(factory)
    await player.play('off')
    expect(factory).not.toHaveBeenCalled()
  })

  it('plays distinct selected sounds on one reused context without overlap', async () => {
    const fake = fakeContext('suspended')
    const factory = vi.fn(() => fake.context)
    const player = createCompletionSoundPlayer(factory)
    await player.play('chime')
    await player.play('mellow')
    expect(factory).toHaveBeenCalledTimes(1)
    expect(fake.resume).toHaveBeenCalledTimes(1)
    expect(fake.frequencies.slice(0, 2)).toEqual([659.25, 987.77])
    expect(fake.frequencies.slice(2)).toEqual([440, 554.37])
    expect(fake.starts).toHaveLength(4)
    expect(fake.starts[2]).toBeGreaterThanOrEqual(fake.stops[1])
  })
})
