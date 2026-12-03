import type { Conversation, ConversationModelSelection, ModelInfo } from './types'

export function conversationModel(
  conversation: Pick<Conversation, 'model' | 'modelSelection'> | null | undefined,
  defaults: ConversationModelSelection,
  models: ModelInfo[],
): ConversationModelSelection {
  if (!conversation) return { model: defaults.model, reasoningEffort: defaults.reasoningEffort }
  const selection = conversation.modelSelection
  if (selection) return selection
  // Imported history may name a model the current Astra catalog does not provide.
  const model = models.some((entry) => entry.name === conversation.model) ? conversation.model : defaults.model
  return { model }
}
