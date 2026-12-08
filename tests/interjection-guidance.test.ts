import { describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../src/shared/types'
import { deliverGuidance, updateGuidance } from '../src/main/interjection'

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
    await deliverGuidance(input, target, () => undefined, () => true)
    expect(input.guidance?.status).toBe('returned')

    const prior = message('prior')
    updateGuidance(prior, 'unconfirmed')
    const next = message('next')
    request.mockRejectedValueOnce(failure({ code: 'guidance_unconfirmed', attemptNotAdmitted: true, blockingIntentId: prior.id }))
      .mockRejectedValueOnce(failure({ code: 'guidance_unconfirmed', attemptNotAdmitted: true }))
    await deliverGuidance(next, target, (id) => id === prior.id ? prior : undefined, () => true)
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
    await deliverGuidance(next, target, (id) => id === prior.id ? prior : undefined, () => true)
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
    const request = vi.fn().mockRejectedValue(failure({ code: 'guidance_unconfirmed', attemptNotAdmitted: true, blockingIntentId: prior.id }))
    const target = { threadId: 'thread', turnId: 'turn', process: { request } }
    await deliverGuidance(next, target, () => prior, () => false)
    expect(request).toHaveBeenCalledTimes(1)
    expect(next.guidance?.status).toBe('returned')

    const applied = message('applied')
    const delayed = vi.fn(async () => {
      updateGuidance(applied, 'applied')
      return receipt(applied.id)
    })
    await deliverGuidance(applied, { ...target, process: { request: delayed } }, () => undefined, () => true)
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
    await deliverGuidance(next, { threadId: 'thread', turnId: 'turn', process: { request } }, () => prior, () => true)
    expect(request).toHaveBeenCalledTimes(2)
    expect(prior.guidance?.status).toBe('returned')
    expect(next.guidance?.status).toBe('returned')
  })
})
