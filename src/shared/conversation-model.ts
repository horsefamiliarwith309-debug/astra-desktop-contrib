import type { Conversation, ConversationModelSelection, ModelInfo } from './types'

export const DEFAULT_ASTRA_MODEL = 'kimi-k3.1-pro'

export function conversationModel(
  conversation: Pick<Conversation, 'model' | 'modelSelection'> | null | undefined,
  defaults: ConversationModelSelection,
  models: ModelInfo[],
): ConversationModelSelection {
  if (!conversation) {
    const available = models.filter((model) => model.active)
    if (available.length === 0 || available.some((model) => model.name === defaults.model)) return { model: defaults.model, reasoningEffort: defaults.reasoningEffort }
    return { model: available.find((model) => model.name === DEFAULT_ASTRA_MODEL)?.name || available[0].name }
  }
  const selection = conversation.modelSelection
  if (selection) return selection
  // A temporarily unavailable catalog must not change an existing conversation's model.
  return { model: conversation.model || defaults.model }
}

export function defaultSubagentModel(models: ModelInfo[]): ModelInfo | undefined {
  return models.find((model) => model.active && model.name === DEFAULT_ASTRA_MODEL)
}
