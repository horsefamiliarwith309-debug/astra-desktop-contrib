import { describe, expect, it } from 'vitest'
import type { CodexDetection } from '@shared/types'
import { codexWorkspaceConversations, setCodexWorkspaceSelected } from '../src/renderer/codex-import-selection'

const detection: CodexDetection = {
  available: true,
  conversations: 3,
  allowedConversations: 3,
  fullConversations: 3,
  metadataOnlyConversations: 0,
  workspaces: 2,
  allowedWorkspaces: 2,
  automations: 0,
  memories: 0,
  skills: 0,
  mcpServers: 0,
  plugins: 0,
  unavailableWorkspaces: 0,
  workspaceItems: [
    { path: '/one', name: 'One', conversations: 2, available: true },
    { path: '/two', name: 'Two', conversations: 1, available: true },
  ],
  conversationItems: [
    { id: 'one-a', label: 'One A', workspacePath: '/one' },
    { id: 'one-b', label: 'One B', workspacePath: '/one' },
    { id: 'two-a', label: 'Two A', workspacePath: '/two' },
  ],
}

describe('Codex workspace conversation selection', () => {
  it('selects a workspace and all of its conversations without changing other groups', () => {
    const result = setCodexWorkspaceSelected({ skills: ['skill-a'] }, detection, '/one', true)
    expect(result.workspaces).toEqual(['/one'])
    expect(result.conversations).toEqual(['one-a', 'one-b'])
    expect(result.skills).toEqual(['skill-a'])
  })

  it('clears only the selected workspace and its conversations', () => {
    const chosen = {
      workspaces: ['/one', '/two'],
      conversations: ['one-a', 'one-b', 'two-a'],
      skills: ['skill-a'],
    }
    const result = setCodexWorkspaceSelected(chosen, detection, '/one', false)
    expect(result.workspaces).toEqual(['/two'])
    expect(result.conversations).toEqual(['two-a'])
    expect(result.skills).toEqual(['skill-a'])
  })

  it('keeps a workspace selectable when detection has no conversation details', () => {
    const result = setCodexWorkspaceSelected({}, { ...detection, conversationItems: undefined }, '/one', true)
    expect(result.workspaces).toEqual(['/one'])
    expect(result.conversations).toEqual([])
  })

  it('returns only conversations belonging to the requested workspace', () => {
    expect(codexWorkspaceConversations(detection, '/one').map((item) => item.id)).toEqual(['one-a', 'one-b'])
    expect(codexWorkspaceConversations(detection, '/missing')).toEqual([])
  })
})
