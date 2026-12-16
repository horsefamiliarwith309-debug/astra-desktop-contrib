import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ChatMessage, Conversation, TaskCheckpoint } from '@shared/types'

const state = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({
  app: { getPath: (name: string) => name === 'userData' ? state.userData : '/tmp' },
}))

import {
  appendConversationCheckpoint,
  checkpointContinuationPrompt,
  checkpointHistory,
  isLatestConversationCheckpoint,
  removeTaskCheckpointData,
  repairTaskCheckpointAnchors,
  saveTaskCheckpointMessage,
} from '../src/main/task-checkpoints'

function message(id: string, role: ChatMessage['role'], text: string): ChatMessage {
  return { id, role, text, createdAt: '2026-11-28T00:00:00.000Z', status: 'completed', tools: [] }
}

function conversation(messages: ChatMessage[]): Conversation {
  return {
    id: 'conversation',
    workspaceId: 'workspace',
    title: 'Checkpoint QA',
    model: 'test-model',
    messages,
    createdAt: '2026-11-28T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
    source: 'astra',
  }
}

function checkpoint(overrides: Partial<TaskCheckpoint> = {}): TaskCheckpoint {
  return {
    id: 'checkpoint',
    conversationId: 'conversation',
    messageId: 'assistant',
    kind: 'turn_completed',
    label: '完成文件修改',
    status: 'completed',
    createdAt: '2026-11-28T00:00:00.000Z',
    updatedAt: '2026-11-28T00:00:00.000Z',
    messageCount: 2,
    ...overrides,
  }
}

describe('task checkpoints', () => {
  let root = ''

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'astra-task-checkpoint-'))
    state.userData = path.join(root, 'app')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('keeps the newest checkpoints and links them to their message', () => {
    const target = conversation([message('user', 'user', 'Start'), message('assistant', 'assistant', 'Done')])
    for (let index = 0; index < 85; index += 1) {
      appendConversationCheckpoint(target, checkpoint({ id: `checkpoint-${index}` }))
    }
    expect(target.checkpoints).toHaveLength(80)
    expect(target.checkpoints?.[0].id).toBe('checkpoint-84')
    expect(target.messages[1].checkpointIds?.[0]).toBe('checkpoint-84')
    expect(target.messages[1].checkpointIds).toHaveLength(80)
    expect(isLatestConversationCheckpoint(target, 'checkpoint-84')).toBe(true)
  })

  it('branches from an immutable copy through the checkpoint message', async () => {
    const target = conversation([
      message('user', 'user', 'Start'),
      message('assistant', 'assistant', 'Done'),
      message('later', 'user', 'Later change'),
    ])
    const early = message('assistant', 'assistant', 'Early result')
    const snapshotPath = await saveTaskCheckpointMessage('frozen-message', early)
    target.messages[1].text = 'Later result'
    const history = await checkpointHistory(target, checkpoint({ messageSnapshotPath: snapshotPath }))
    expect(history.map((item) => item.id)).toEqual(['user', 'assistant'])
    expect(history[1].text).toBe('Early result')
    history[1].text = 'Changed copy'
    expect(target.messages[1].text).toBe('Later result')
    await expect(checkpointHistory(target, checkpoint({ messageId: 'missing' }))).rejects.toThrow('无法与恢复后的消息确认对应关系')
  })

  it('removes only the frozen message file for an evicted checkpoint', async () => {
    const snapshot = message('assistant', 'assistant', 'Done')
    const removed = await saveTaskCheckpointMessage('removed', snapshot)
    const retained = await saveTaskCheckpointMessage('retained', snapshot)
    const legacyCheckpoint = {
      ...checkpoint({ messageSnapshotPath: removed }),
      workspaceTree: { repoRoot: 'old-workspace', workspaceRelative: '.', worktreeTree: 'old-tree' },
    }
    await removeTaskCheckpointData(legacyCheckpoint)
    await expect(readFile(removed)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(JSON.parse(await readFile(retained, 'utf8'))).toEqual(snapshot)
  })

  it('repairs a uniquely matched checkpoint and leaves normal checkpoints unchanged', async () => {
    const unavailableReason = '此检查点无法与恢复后的消息确认对应关系。请从备份恢复原会话，或在已恢复的消息上重新保存检查点。'
    const target = conversation([
      message('available', 'assistant', 'Already available'),
      message('recovered', 'assistant', 'Recovered result'),
    ])
    target.runtimeId = 'runtime'
    const normal = checkpoint({ id: 'normal', messageId: 'available', runtimeId: 'runtime' })
    const missing = checkpoint({ id: 'missing', messageId: 'original', runtimeId: 'runtime', unavailableReason })
    const messageSnapshotPath = await saveTaskCheckpointMessage(missing.id, message('original', 'assistant', 'Recovered result'))
    target.checkpoints = [normal, { ...missing, messageSnapshotPath }]

    await expect(repairTaskCheckpointAnchors(target, 'runtime')).resolves.toEqual({ repairedCount: 1, remainingCount: 0 })
    expect(target.messages[0].id).toBe('available')
    expect(target.messages[1].id).toBe('original')
    expect(target.checkpoints[0]).toEqual(normal)
    expect(target.checkpoints[1].unavailableReason).toBeUndefined()
    expect((await checkpointHistory(target, target.checkpoints[1])).map((item) => item.id)).toEqual(['available', 'original'])
    await expect(repairTaskCheckpointAnchors(target, 'runtime')).resolves.toEqual({ repairedCount: 0, remainingCount: 0 })
    expect(target.checkpoints).toHaveLength(2)
  })

  it('reports partial repair without guessing ambiguous checkpoint anchors', async () => {
    const unavailableReason = '此检查点无法与恢复后的消息确认对应关系。请从备份恢复原会话，或在已恢复的消息上重新保存检查点。'
    const target = conversation([
      message('recovered-unique', 'assistant', 'Unique result'),
      message('recovered-duplicate-a', 'assistant', 'Duplicate result'),
      message('recovered-duplicate-b', 'assistant', 'Duplicate result'),
    ])
    target.runtimeId = 'runtime'
    const unique = checkpoint({ id: 'unique', messageId: 'original-unique', runtimeId: 'runtime', unavailableReason })
    const ambiguous = checkpoint({ id: 'ambiguous', messageId: 'original-ambiguous', runtimeId: 'runtime', unavailableReason, messageCount: 1 })
    const uniqueSnapshot = await saveTaskCheckpointMessage(unique.id, message('original-unique', 'assistant', 'Unique result'))
    const ambiguousSnapshot = await saveTaskCheckpointMessage(ambiguous.id, message('original-ambiguous', 'assistant', 'Duplicate result'))
    target.checkpoints = [
      { ...unique, messageSnapshotPath: uniqueSnapshot },
      { ...ambiguous, messageSnapshotPath: ambiguousSnapshot },
    ]

    await expect(repairTaskCheckpointAnchors(target, 'runtime')).resolves.toEqual({ repairedCount: 1, remainingCount: 1 })
    expect(target.messages[0].id).toBe('original-unique')
    expect(target.messages[1].id).toBe('recovered-duplicate-a')
    expect(target.messages[2].id).toBe('recovered-duplicate-b')
    expect(target.checkpoints[0].unavailableReason).toBeUndefined()
    expect(target.checkpoints[1].unavailableReason).toContain('多条内容相同')
  })

  it('uses checkpoint positions to repair empty and duplicate recovered messages', async () => {
    const unavailableReason = '此检查点无法与恢复后的消息确认对应关系。请从备份恢复原会话，或在已恢复的消息上重新保存检查点。'
    const target = conversation([
      message('recovered-empty', 'assistant', ''),
      message('recovered-duplicate-a', 'assistant', 'Duplicate result'),
      message('recovered-duplicate-b', 'assistant', 'Duplicate result'),
    ])
    target.runtimeId = 'runtime'
    const empty = checkpoint({ id: 'empty', messageId: 'original-empty', runtimeId: 'runtime', unavailableReason, messageCount: 1 })
    const duplicate = checkpoint({ id: 'duplicate', messageId: 'original-duplicate', runtimeId: 'runtime', unavailableReason, messageCount: 3 })
    const emptySnapshot = await saveTaskCheckpointMessage(empty.id, message('original-empty', 'assistant', ''))
    const duplicateSnapshot = await saveTaskCheckpointMessage(duplicate.id, message('original-duplicate', 'assistant', 'Duplicate result'))
    target.checkpoints = [
      { ...empty, messageSnapshotPath: emptySnapshot },
      { ...duplicate, messageSnapshotPath: duplicateSnapshot },
    ]

    await expect(repairTaskCheckpointAnchors(target, 'runtime')).resolves.toEqual({ repairedCount: 2, remainingCount: 0 })
    expect(target.messages.map((item) => item.id)).toEqual(['original-empty', 'recovered-duplicate-a', 'original-duplicate'])
    expect(target.checkpoints.every((item) => !item.unavailableReason)).toBe(true)
  })

  it('explains unrecoverable checkpoints without changing recovered messages', async () => {
    const unavailableReason = '此检查点无法与恢复后的消息确认对应关系。请从备份恢复原会话，或在已恢复的消息上重新保存检查点。'
    const target = conversation([message('recovered', 'assistant', 'Recovered result')])
    target.runtimeId = 'runtime'
    const otherRuntime = checkpoint({ id: 'other-runtime', messageId: 'original', runtimeId: 'other', unavailableReason })
    const messageSnapshotPath = await saveTaskCheckpointMessage(otherRuntime.id, message('original', 'assistant', 'Recovered result'))
    const withoutSnapshot = checkpoint({ id: 'without-snapshot', messageId: 'absent', runtimeId: 'runtime', unavailableReason })
    target.checkpoints = [{ ...otherRuntime, messageSnapshotPath }, withoutSnapshot]
    const beforeMessages = structuredClone(target.messages)

    await expect(repairTaskCheckpointAnchors(target, 'runtime')).resolves.toEqual({ repairedCount: 0, remainingCount: 2 })
    expect(target.messages).toEqual(beforeMessages)
    expect(target.checkpoints[0].unavailableReason).toContain('另一个会话运行时')
    expect(target.checkpoints[1].unavailableReason).toContain('消息快照缺失或无法读取')
  })

  it('asks the model to continue without repeating completed tools', () => {
    const prompt = checkpointContinuationPrompt(checkpoint({ label: '完成写入' }))
    expect(prompt).toContain('完成写入')
    expect(prompt).toContain('不要重复执行已经完成的工具')
    expect(prompt).toContain('保留这些修改')
  })
})
