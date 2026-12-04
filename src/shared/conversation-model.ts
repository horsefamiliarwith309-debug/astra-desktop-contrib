import type { Conversation, ConversationModelSelection, ModelInfo } from './types'

export function conversationModel(
  conversation: Pick<Conversation, 'model' | 'modelSelection'> | null | undefined,
  defaults: ConversationModelSelection,
  _models: ModelInfo[],
): ConversationModelSelection {
  if (!conversation) return { model: defaults.model, reasoningEffort: defaults.reasoningEffort }
  const selection = conversation.modelSelection
  if (selection) return selection
  // A temporarily unavailable catalog must not change an existing conversation's model.
  return { model: conversation.model || defaults.model }
}
