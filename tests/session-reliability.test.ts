import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { desktopUserDataPath, updateLaunchArgs } from '../src/main/user-data'
import { conversationModel } from '../src/shared/conversation-model'
import { observeWithReconnect, isTransientConnectionError } from '../src/main/turn-reconnect'
import { buildRecentConversationItems, buildWorkspaceConversationItems } from '../src/renderer/conversation-groups'
import type { Conversation } from '../src/shared/types'

describe('upgrade history location', () => {
  it('reuses historical data across app names, pins the restart directory, and preserves corrupt/explicit indexes', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'astra-data-upgrade-'))
    try {
      const canonical = path.join(root, 'astra-desktop'), packaged = path.join(root, 'Astra Desktop')
      await mkdir(canonical); await mkdir(packaged)
      const original = JSON.stringify({ conversations: [{ id: 'kept' }], settings: { model: 'original' } })
      await writeFile(path.join(canonical, 'workspace.json'), original)
      await writeFile(path.join(packaged, 'workspace.json'), JSON.stringify({ conversations: [] }))
      expect(desktopUserDataPath(root, packaged, false)).toBe(canonical)
      expect(desktopUserDataPath(root, packaged, true)).toBe(packaged)
      await writeFile(path.join(packaged, 'workspace.json'), '{broken')
      expect(desktopUserDataPath(root, packaged, false)).toBe(packaged)
      expect(await readFile(path.join(canonical, 'workspace.json'), 'utf8')).toBe(original)
      expect(await readFile(path.join(packaged, 'workspace.json'), 'utf8')).toBe('{broken')
      expect(updateLaunchArgs(['--user-data-dir', '/old', '--safe', '--user-data-dir=/other'], canonical))
        .toEqual(['--safe', `--user-data-dir=${canonical}`])
    } finally { await rm(root, { recursive: true, force: true }) }
  })
})

describe('unsent conversation and historical model identity', () => {
  const chat: Conversation = { id: 'draft', workspaceId: 'w', title: 'New conversation', model: 'historical-model',
    source: 'astra', messages: [], createdAt: '2026-12-04', updatedAt: '2026-12-04' }
  it('hides only unsent drafts, preserves unloaded/error/imported history, and shows the first accepted input', () => {
    const history = { ...chat, id: 'history', messageCount: 2 }
    const unreadable = { ...chat, id: 'broken', snapshotReadError: 'preserved' }
    const imported = { ...chat, id: 'import', source: 'codex' as const }
    const chats = [chat, history, unreadable, imported]
    expect(buildWorkspaceConversationItems(chats, 'w').map((item) => item.id)).toEqual(['history', 'broken', 'import'])
    expect(buildRecentConversationItems(chats).map((item) => item.id)).toEqual(['broken', 'history', 'import'])
    expect(buildRecentConversationItems([{ ...chat, messageCount: 1 }])).toHaveLength(1)
  })
  it('never substitutes another model when a catalog is temporarily empty or a default changes', () => {
    expect(conversationModel(chat, { model: 'other-default' }, [])).toEqual({ model: 'historical-model' })
    expect(conversationModel({ ...chat, modelSelection: { model: 'chosen', reasoningEffort: 'high' } }, { model: 'different' }, []))
      .toEqual({ model: 'chosen', reasoningEffort: 'high' })
    expect(conversationModel(null, { model: 'new-default' }, [])).toEqual({ model: 'new-default', reasoningEffort: undefined })
  })
})

describe('accepted run reconnection without replay', () => {
  const wait = async () => {}
  it('recovers a running task after two failed reads and projects the completed result once', async () => {
    const progress = vi.fn(async (_attempt: number | null) => {})
    const accept = vi.fn(async (_value: { done: boolean }) => {})
    const probe = vi.fn().mockRejectedValueOnce(new Error('ECONNRESET')).mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce({ done: false }).mockResolvedValueOnce({ done: true })
    await observeWithReconnect({ probe, accept, alive: () => true, progress, wait })
    expect(progress.mock.calls.map(([attempt]) => attempt)).toEqual([1, 2, 3, null])
    expect(accept).toHaveBeenCalledTimes(2)
    expect(probe).toHaveBeenCalledTimes(4)
  })
  it('fails only after exactly five consecutive connection failures', async () => {
    const probe = vi.fn(async () => { throw new Error('network unavailable') })
    const progress = vi.fn(async (_attempt: number | null) => {})
    await expect(observeWithReconnect({ probe, accept: async () => {}, alive: () => true, progress, wait })).rejects.toThrow('network unavailable')
    expect(probe).toHaveBeenCalledTimes(5)
    expect(progress.mock.calls.map(([attempt]) => attempt)).toEqual([1, 2, 3, 4, 5])
  })
  it('stops after user cancellation without publishing stale output', async () => {
    let alive = true
    const accept = vi.fn(async () => {})
    await observeWithReconnect({ probe: async () => { alive = false; return { done: true } }, accept,
      alive: () => alive, progress: async () => {}, wait })
    expect(accept).not.toHaveBeenCalled()
  })
  it('does not retry authentication, commit-unknown, or permanent validation failures', async () => {
    expect(isTransientConnectionError('network unauthorized')).toBe(false)
    expect(isTransientConnectionError('connection lost, commitUnknown')).toBe(false)
    const probe = vi.fn(async () => { throw new Error('MOI auth generation changed') })
    await expect(observeWithReconnect({ probe, accept: async () => {}, alive: () => true, progress: async () => {}, wait })).rejects.toThrow('generation changed')
    expect(probe).toHaveBeenCalledTimes(1)
  })
})
