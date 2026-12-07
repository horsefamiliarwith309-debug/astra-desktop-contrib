import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Conversation } from '../src/shared/types'
import { summarizeUsage } from '../src/shared/usage'
import { extendConversationFromJournal, isAstraJournalPath, listAstraJournals, readAstraJournal, resolveAstraJournalSelection, type AstraJournal } from '../src/main/journal'

describe('Astra journal import', () => {
  it('reads turns, tools and usage directly from local JSONL', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'astra-desktop-journal-'))
    const filePath = path.join(directory, 'session-1.jsonl')
    try {
      await writeFile(filePath, [
        JSON.stringify({ type: 'session_start', ts: '2026-11-26T07:00:00Z', session_id: 'session-1' }),
        JSON.stringify({ type: 'pipeline_feedback', ts: '2026-11-26T07:00:01Z', turn: 1, metadata: { runtime_feedback: { run_usage: { prompt: 100, completion: 20, cache_read: 30 } } } }),
        JSON.stringify({
          type: 'turn', ts: '2026-11-26T07:00:02Z', turn: 1, model: 'deepseek-v4.1-flash',
          user_input: 'Run pwd', assistant_output: '/workspace',
          tool_calls: [{ tool_call_id: 'tool-1', name: 'bash', ok: true, ms: 12, args_full: '{"command":"pwd"}', result_full: '/workspace' }],
        }),
        JSON.stringify({ type: 'transcript_item', ts: '2026-11-26T07:00:03Z', transcript_item: { message: { role: 'assistant', content: '/workspace' } } }),
      ].join('\n'))

      const journal = await readAstraJournal(filePath)
      expect(journal?.id).toBe('session-1')
      expect(journal?.title).toBe('Run pwd')
      expect(journal?.messages).toHaveLength(2)
      expect(journal?.messages[1].tools[0]).toMatchObject({ id: 'tool-1', name: 'bash', status: 'completed', durationMs: 12 })
      expect(journal?.messages[1].usage).toEqual({ input: 130, output: 20 })
      expect(journal?.messages[1].model).toBe('deepseek-v4.1-flash')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('uses cached input and deltas from cumulative run usage', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'astra-desktop-journal-usage-'))
    const filePath = path.join(directory, 'session-usage.jsonl')
    let sequence = 0
    const timestamp = () => new Date(Date.UTC(2026, 10, 26, 7, 0, sequence++)).toISOString()
    const feedback = (runId: string, turn: number, usage: Record<string, number>) => JSON.stringify({
      type: 'pipeline_feedback', ts: timestamp(), turn,
      metadata: { runtime_feedback: { identity: { run_id: runId }, run_usage: usage } },
    })
    const turn = (index: number, output: string) => JSON.stringify({
      type: 'turn', ts: timestamp(), turn: index, assistant_output: output, tool_calls: [],
    })
    try {
      await writeFile(filePath, [
        JSON.stringify({ type: 'session_start', ts: timestamp(), session_id: 'session-usage' }),
        feedback('run-1', 1, { prompt: 100, cache_read: 30, cache_creation: 4, completion: 20 }),
        feedback('run-1', 1, { prompt: 125, cache_read: 35, cache_creation: 5, completion: 25 }),
        JSON.stringify({
          type: 'turn', ts: timestamp(), turn: 1, assistant_output: 'first',
          tokens_in: 125, tokens_out: 25, cache_read_tokens: 35, cache_creation_tokens: 5,
        }),
        feedback('run-1', 2, { prompt: 150, cache_read: 40, cache_creation: 7, completion: 30 }),
        turn(2, 'second'),
        feedback('run-2', 3, { prompt: 0, cache_read: 80, cache_creation: 2, completion: 3 }),
        turn(3, 'third'),
        feedback('run-2', 4, { prompt: 10, cache_read: 90, cache_creation: 4, completion: 8 }),
        turn(4, 'fourth'),
        feedback('run-3', 5, { cache_read: 50 }),
        turn(5, 'missing usage'),
      ].join('\n'))

      const journal = await readAstraJournal(filePath)
      expect(journal).not.toBeNull()
      if (!journal) return
      expect(journal.messages.map((message) => message.usage)).toEqual([
        { input: 165, output: 25 },
        { input: 32, output: 5 },
        { input: 82, output: 3 },
        { input: 22, output: 5 },
        undefined,
      ])

      const conversation: Conversation = {
        id: journal.id,
        workspaceId: 'workspace',
        title: journal.title,
        model: journal.model,
        messages: journal.messages,
        createdAt: journal.createdAt,
        updatedAt: journal.updatedAt,
        source: 'astra',
      }
      const summary = summarizeUsage([conversation], { range: 'all', now: new Date('2026-11-26T08:00:00Z') })
      expect(summary.totals).toEqual({ input: 301, output: 38, total: 339 })
      expect(summary.recordCount).toBe(4)
      expect(summary.assistantCount).toBe(5)
      expect(summary.models[0]).toMatchObject({ input: 301, output: 38, total: 339 })
      expect(summary.conversations[0]).toMatchObject({ input: 301, output: 38, total: 339 })
      expect(summary.days.find((day) => day.date === '2026-11-26')).toMatchObject({ input: 301, output: 38, total: 339 })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('uses terminal turn counts when the journal has no valid feedback for that turn', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'astra-desktop-terminal-usage-'))
    const filePath = path.join(directory, 'session-terminal.jsonl')
    const ts = '2026-11-26T07:00:00.000Z'
    const turns = [
      { tokens_in: 100, tokens_out: 20, cache_read_tokens: 30, cache_creation_tokens: 5 },
      { tokens_in: 0, tokens_out: 3, cache_read_tokens: 80 },
      { tokens_in: 0, tokens_out: 0 },
      { tokens_in: 8 },
      { tokens_in: 10, tokens_out: 5, cache_read_tokens: -1 },
    ]
    try {
      await writeFile(filePath, turns.map((usage, index) => JSON.stringify({
        type: 'turn', ts, turn: index + 1, assistant_output: `answer ${index + 1}`, ...usage,
      })).join('\n'))
      const journal = await readAstraJournal(filePath)
      expect(journal?.messages.map((message) => message.usage)).toEqual([
        { input: 135, output: 20 },
        { input: 80, output: 3 },
        { input: 0, output: 0 },
        undefined,
        undefined,
      ])
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('repairs persisted usage when refreshing an existing journal conversation', () => {
    const timestamp = '2026-11-26T07:00:00.000Z'
    const conversation: Conversation = {
      id: 'session-usage', workspaceId: 'workspace', title: 'local', model: 'test',
      createdAt: timestamp, updatedAt: timestamp, source: 'astra',
      messages: [
        { id: 'local-user', role: 'user', text: 'question', createdAt: timestamp, status: 'completed', tools: [] },
        { id: 'local-assistant', role: 'assistant', text: 'answer', createdAt: timestamp, status: 'completed', tools: [], detail: 'keep local detail', usage: { input: 0, output: 20 } },
      ],
    }
    const journal: AstraJournal = {
      id: conversation.id, title: conversation.title, model: conversation.model,
      createdAt: timestamp, updatedAt: timestamp, sourcePath: '/source/session-usage.jsonl',
      messages: [
        { id: 'journal-user', role: 'user', text: 'question', createdAt: timestamp, status: 'completed', tools: [] },
        { id: 'journal-assistant', role: 'assistant', text: 'answer', createdAt: timestamp, status: 'completed', tools: [], usage: { input: 130, output: 20 } },
      ],
    }

    expect(extendConversationFromJournal(conversation, journal)).toBe(true)
    expect(conversation.messages[1]).toMatchObject({
      id: 'local-assistant', detail: 'keep local detail', usage: { input: 130, output: 20 },
    })
    expect(extendConversationFromJournal(conversation, journal)).toBe(false)

    journal.messages[1] = { ...journal.messages[1], usage: undefined }
    expect(extendConversationFromJournal(conversation, journal)).toBe(false)
    expect(conversation.messages[1].usage).toEqual({ input: 130, output: 20 })
  })

  it('lists only direct session journals, not nested runtime artifacts', async () => {
    const previousRoot = process.env.ASTRA_LOCAL_STATE_ROOT
    const root = await mkdtemp(path.join(os.tmpdir(), 'astra-desktop-root-'))
    process.env.ASTRA_LOCAL_STATE_ROOT = root
    try {
      const sessionsRoot = path.join(root, 'sessions', 'v1', 'users', 'account', 'sessions')
      const journalPath = path.join(sessionsRoot, 'session-1.jsonl')
      const nestedPath = path.join(sessionsRoot, 'session-1', 'step_events.jsonl')
      await mkdir(path.dirname(nestedPath), { recursive: true })
      await writeFile(journalPath, '{}\n')
      await writeFile(nestedPath, '{}\n')

      expect(isAstraJournalPath(journalPath)).toBe(true)
      expect(isAstraJournalPath(nestedPath)).toBe(false)
      expect(await listAstraJournals()).toEqual([journalPath])
    } finally {
      if (previousRoot === undefined) delete process.env.ASTRA_LOCAL_STATE_ROOT
      else process.env.ASTRA_LOCAL_STATE_ROOT = previousRoot
      await rm(root, { recursive: true, force: true })
    }
  })

  it('imports only discovered journals that were explicitly selected', () => {
    const available = ['/source/selected.jsonl', '/source/unselected.jsonl']

    expect(resolveAstraJournalSelection(available, ['/source/selected.jsonl', '/outside/other.jsonl'])).toEqual(['/source/selected.jsonl'])
    expect(resolveAstraJournalSelection(available, [])).toEqual([])
    expect(() => resolveAstraJournalSelection(available, undefined)).toThrow('请选择要导入的 Astra 会话。')
  })
})
