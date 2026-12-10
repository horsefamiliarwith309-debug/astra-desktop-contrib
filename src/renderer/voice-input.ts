export function voiceTranscriptInsertion(current: string, transcript: string, start = current.length, end = start): { text: string; caret: number } {
  const inserted = transcript.trim()
  const safeStart = Math.max(0, Math.min(start, current.length))
  const safeEnd = Math.max(safeStart, Math.min(end, current.length))
  if (!inserted) return { text: current, caret: safeStart }
  return {
    text: current.slice(0, safeStart) + inserted + current.slice(safeEnd),
    caret: safeStart + inserted.length,
  }
}

export function insertVoiceTranscript(current: string, transcript: string, start = current.length, end = start): string {
  return voiceTranscriptInsertion(current, transcript, start, end).text
}
