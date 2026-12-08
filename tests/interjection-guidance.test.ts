import { describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../src/shared/types'
import { deliverGuidance, reconcileGuidanceFromEvents, releaseReturnedGuidances, settleGuidance, updateGuidance } from '../src/main/interjection'
import { parseAstraSessionInspection } from '../src/main/subagents'

function message(id: string): ChatMessage {
  return { id, role: 'user', text: `text ${id}`, createdAt: '2026-12-08T00:00:00Z', tools: [],
    guidance: { turnId: 'turn', status: 'submitting' } }
}

function failure(data: object): Error {
  return new Error('guidance rejected', { cause: { data } })
}

function receipt(id: string) {
  return { intentId: id, runId: 'run', status: 'accepted_remote', eventIndex: 7 }
}

describe('active guidance delivery', () => {
  it('returns a known unsent first attempt without resolving an earlier uncertain retry', async () => {
    const input = message('first')
    const request = vi.fn().mockRejectedValue(failure({ code: 'guidance_unconfirmed', attemptNotAdmitted: true }))
    const target = { threadId: 'thread', turnId: 'turn', process: { request } }
    await deliverGuidance(input, target, [input], () => true, () => true)
    expect(input.guidance?.status).toBe('returned')

    const prior = message('prior')
    updateGuidance(prior, 'unconfirmed')
    const next = message('next')
    request.mockRejectedValueOnce(failure({ code: 'guidance_unconfirmed', attemptNotAdmitted: true, blockingIntentId: prior.id }))
      .mockRejectedValueOnce(failure({ code: 'guidance_unconfirmed', attemptNotAdmitted: true }))
    await deliverGuidance(next, target, [prior, next], () => true, () => true)
    expect(prior.guidance?.status).toBe('unconfirmed')
    expect(next.guidance?.status).toBe('returned')
  })

  it('reconciles the original identity before sending the later input', async () => {
    const prior = message('prior')
    updateGuidance(prior, 'unconfirmed')
    const next = message('next')
    const request = vi.fn()
      .mockRejectedValueOnce(failure({ code: 'guidance_unconfirmed', attemptNotAdmitted: true, blockingIntentId: prior.id }))
      .mockResolvedValueOnce(receipt(prior.id))
      .mockResolvedValueOnce(receipt(next.id))
    const target = { threadId: 'thread', turnId: 'turn', process: { request } }
    await deliverGuidance(next, target, [prior, next], () => true, () => true)
    expect(request.mock.calls.map(([, params]) => [params.intentId, params.text])).toEqual([
      ['next', 'text next'], ['prior', 'text prior'], ['next', 'text next'],
    ])
    expect(prior.guidance?.status).toBe('accepted')
    expect(next.guidance?.status).toBe('accepted')
    expect(target).toMatchObject({ runId: 'run' })
  })

  it('does not retry after the turn stops or overwrite an applied event', async () => {
    const prior = message('prior')
    updateGuidance(prior, 'unconfirmed')
    const next = message('next')
    let active = true
    const request = vi.fn().mockImplementation(async () => {
      active = false
      throw failure({ code: 'guidance_unconfirmed', attemptNotAdmitted: true, blockingIntentId: prior.id })
    })
    const target = { threadId: 'thread', turnId: 'turn', process: { request } }
    await deliverGuidance(next, target, [prior, next], () => true, () => active)
    expect(request).toHaveBeenCalledTimes(1)
    expect(next.guidance?.status).toBe('returned')

    const applied = message('applied')
    const delayed = vi.fn(async () => {
      updateGuidance(applied, 'applied')
      return receipt(applied.id)
    })
    await deliverGuidance(applied, { ...target, process: { request: delayed } }, [applied], () => true, () => true)
    expect(applied.guidance?.status).toBe('applied')
  })

  it('does not let a later input overtake an earlier returned disposition', async () => {
    const prior = message('prior')
    updateGuidance(prior, 'unconfirmed')
    const next = message('next')
    const request = vi.fn()
      .mockRejectedValueOnce(failure({ code: 'guidance_unconfirmed', attemptNotAdmitted: true, blockingIntentId: prior.id }))
      .mockImplementationOnce(async () => {
        updateGuidance(prior, 'returned')
        return receipt(prior.id)
      })
    await deliverGuidance(next, { threadId: 'thread', turnId: 'turn', process: { request } }, [prior, next], () => true, () => true)
    expect(request).toHaveBeenCalledTimes(2)
    expect(prior.guidance?.status).toBe('returned')
    expect(next.guidance?.status).toBe('returned')
  })

  it('keeps later guidance behind a returned input after recovery fails', async () => {
    const prior = message('prior'), next = message('next'), later = message('later')
    updateGuidance(prior, 'unconfirmed')
    const request = vi.fn()
      .mockRejectedValueOnce(failure({ code: 'guidance_unconfirmed', attemptNotAdmitted: true, blockingIntentId: prior.id }))
      .mockRejectedValueOnce(failure({ code: 'guidance_unconfirmed' }))
    const target = { threadId: 'thread', turnId: 'turn', process: { request } }
    const messages = [prior, next, later]
    await deliverGuidance(next, target, messages, () => true, () => true)
    await deliverGuidance(later, target, messages, () => true, () => true)
    expect(request.mock.calls.map(([, params]) => params.intentId)).toEqual(['next', 'prior'])
    expect(next.guidance?.status).toBe('returned')
    expect(later.guidance?.status).toBe('returned')
  })

  it('releases a late not-admitted retry and subsequent inputs in order', async () => {
    const prior = message('prior'), next = message('next')
    updateGuidance(prior, 'unconfirmed')
    const conversation = { messages: [prior, next] }
    let active = true
    const request = vi.fn()
      .mockRejectedValueOnce(failure({ code: 'guidance_unconfirmed', attemptNotAdmitted: true, blockingIntentId: prior.id }))
      .mockImplementationOnce(async () => {
        active = false
        settleGuidance(conversation, 'turn')
        expect(releaseReturnedGuidances(conversation, 'turn', 'completed', () => true)).toBe(false)
        throw failure({ code: 'guidance_intent_not_admitted' })
      })
    await deliverGuidance(next, { threadId: 'thread', turnId: 'turn', process: { request } }, conversation.messages, () => true, () => active)
    expect(releaseReturnedGuidances(conversation, 'turn', 'completed', () => true)).toBe(true)
    expect(conversation.messages.map((entry) => [entry.id, entry.status])).toEqual([
      ['prior', 'queued'], ['next', 'queued'],
    ])
    expect(releaseReturnedGuidances(conversation, 'turn', 'completed', () => true)).toBe(false)
  })

  it('retains later follow-ups while an earlier outcome remains unknown', async () => {
    const prior = message('prior'), next = message('next')
    updateGuidance(prior, 'unconfirmed')
    updateGuidance(next, 'returned')
    const conversation = { messages: [prior, next] }
    expect(releaseReturnedGuidances(conversation, 'turn', 'completed', () => true)).toBe(false)
    expect(next.status).toBe('interrupted')
    updateGuidance(prior, 'applied')
    expect(releaseReturnedGuidances(conversation, 'turn', 'completed', () => true)).toBe(true)
    expect(next.status).toBe('queued')
  })

  it('does not release later inputs past a failed returned follow-up, even after reordering', () => {
    const prior = message('prior'), next = message('next')
    updateGuidance(prior, 'returned')
    prior.queuedFollowUpToTurnId = 'turn'
    prior.status = 'failed'
    updateGuidance(next, 'returned')
    // Queued follow-ups are moved to the end of the conversation.
    const conversation = { messages: [next, prior] }
    expect(releaseReturnedGuidances(conversation, 'turn', 'completed', () => true)).toBe(false)
    expect(next.status).toBe('interrupted')
  })

  it('keeps returned inputs in place while a later delivery is still unconfirmed', () => {
    const prior = message('prior'), next = message('next')
    updateGuidance(prior, 'returned')
    updateGuidance(next, 'unconfirmed')
    const conversation = { messages: [prior, next] }
    expect(releaseReturnedGuidances(conversation, 'turn', 'completed', () => true)).toBe(false)
    expect(conversation.messages.map((entry) => [entry.id, entry.status])).toEqual([
      ['prior', 'interrupted'], ['next', undefined],
    ])
  })

  it('reconciles guidance from the existing Run projection during reconnect', () => {
    const applied = message('applied'), returned = message('returned')
    applied.text = '\u0085text applied\u0085'
    updateGuidance(applied, 'unconfirmed')
    updateGuidance(returned, 'unconfirmed')
    const inspection = parseAstraSessionInspection({
      run_tree: { runs: [{ run_id: 'run', depth: 0, status: 'completed' }] },
      run_projections: [{ run_id: 'run', recent_events: [
        { type: 'user_intent_applied', run_id: 'run', intent_id: applied.id, delivery: 'guide_current_run', status: 'applied', event_index: 3, content: 'text applied' },
        { type: 'user_intent_returned', run_id: 'run', intent_id: returned.id, delivery: 'guide_current_run', status: 'returned', event_index: 4, content: returned.text },
      ] }],
      transcript: { items: [] },
    })
    const messages = [applied, returned]
    expect(reconcileGuidanceFromEvents(messages, 'turn', 'run', inspection.eventsByRunId.get('run') || [], () => true)).toBe(true)
    expect(applied.guidance?.status).toBe('applied')
    expect(returned.guidance?.status).toBe('returned')
    settleGuidance({ messages }, 'turn')
    expect(releaseReturnedGuidances({ messages }, 'turn', 'completed', () => true)).toBe(true)
    expect(returned.status).toBe('queued')
  })

  it('leaves missing, conflicting or mismatched recovered facts unconfirmed', () => {
    const input = message('input')
    updateGuidance(input, 'unconfirmed')
    const event = { type: 'user_intent_applied', run_id: 'run', intent_id: input.id,
      delivery: 'guide_current_run', status: 'applied', event_index: 1, content: input.text }
    for (const events of [
      [], [{ ...event, run_id: 'other' }], [{ ...event, content: 'different' }],
      [{ ...event, event_index: -1 }], [{ ...event, status: 'returned' }],
      [event, { ...event, type: 'user_intent_returned', status: 'returned' }],
    ]) {
      expect(reconcileGuidanceFromEvents([input], 'turn', 'run', events, () => true)).toBe(false)
    }
    expect(reconcileGuidanceFromEvents([input], 'turn', 'run', [event], () => false)).toBe(false)
    expect(input.guidance?.status).toBe('unconfirmed')
  })

  it('places returned guidance before later queued input', () => {
    const input = message('input')
    input.createdAt = '2026-12-08T00:00:01.000Z'
    const earlier: ChatMessage = { ...message('earlier'), guidance: undefined, status: 'queued', createdAt: '2026-12-08T00:00:00.000Z' }
    const later: ChatMessage = { ...message('later'), guidance: undefined, status: 'queued', createdAt: '2026-12-08T00:00:02.000Z' }
    updateGuidance(input, 'returned')
    const messages = [input, earlier, later]
    expect(releaseReturnedGuidances({ messages }, 'turn', 'completed', (candidate) => candidate === input)).toBe(true)
    expect(messages.map((entry) => entry.id)).toEqual(['earlier', 'input', 'later'])
  })

  it('returns a message that never left the delivery chain before settlement', async () => {
    const pending = message('pending')
    const conversation = { messages: [pending] }
    settleGuidance(conversation, 'turn')
    const request = vi.fn()
    await deliverGuidance(pending, { threadId: 'thread', turnId: 'turn', process: { request } }, conversation.messages, () => true, () => false)
    expect(request).not.toHaveBeenCalled()
    expect(pending.guidance?.status).toBe('returned')
    expect(releaseReturnedGuidances(conversation, 'turn', 'completed', () => true)).toBe(true)
    expect(pending.status).toBe('queued')
  })
})
