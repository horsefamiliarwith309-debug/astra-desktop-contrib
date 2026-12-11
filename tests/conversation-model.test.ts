import { describe, expect, it } from 'vitest'
import { conversationModel, DEFAULT_ASTRA_MODEL } from '../src/shared/conversation-model'

const model = (name: string, active = true) => ({
  name, active, description: '', contextWindow: 0, maxCompletionTokens: 0, reasoningEfforts: [],
})

describe('conversation model preferences', () => {
  it('prefers Kimi for a new account without overriding any available saved preference', () => {
    const models = [model('first-model'), model(DEFAULT_ASTRA_MODEL), model('my-model')]
    expect(conversationModel(null, { model: DEFAULT_ASTRA_MODEL }, models).model).toBe(DEFAULT_ASTRA_MODEL)
    expect(conversationModel(null, { model: 'my-model', reasoningEffort: 'high' }, models))
      .toEqual({ model: 'my-model', reasoningEffort: 'high' })
  })

  it('uses an available model when the preferred default is missing without carrying the preferred effort', () => {
    expect(conversationModel(null, { model: DEFAULT_ASTRA_MODEL, reasoningEffort: 'high' },
      [model(DEFAULT_ASTRA_MODEL, false), model('available-model')])).toEqual({ model: 'available-model' })
    expect(conversationModel(null, { model: DEFAULT_ASTRA_MODEL }, []).model).toBe(DEFAULT_ASTRA_MODEL)
  })

  it('keeps both legacy and manually selected existing models even when absent from the catalog', () => {
    const models = [model(DEFAULT_ASTRA_MODEL)]
    const defaults = { model: DEFAULT_ASTRA_MODEL }
    expect(conversationModel({ model: 'legacy-model' }, defaults, models)).toEqual({ model: 'legacy-model' })
    expect(conversationModel({ model: 'legacy-model', modelSelection: { model: 'manual-model', reasoningEffort: 'low' } }, defaults, models))
      .toEqual({ model: 'manual-model', reasoningEffort: 'low' })
  })
})
