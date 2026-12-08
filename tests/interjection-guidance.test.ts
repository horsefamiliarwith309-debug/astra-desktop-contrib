import { describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../src/shared/types'
import { deliverGuidance, releaseReturnedGuidances, settleGuidance, updateGuidance } from '../src/main/interjection'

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
