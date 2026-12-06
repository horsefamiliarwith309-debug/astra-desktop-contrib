import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AgentImportSource, CodexImportOptions, Conversation, Workspace } from '@shared/types'

const runtime = vi.hoisted(() => ({ appRoot: '' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.appRoot } }))

import {
  agentImportRoot,
  detectAgentImport,
  importAgentSnapshot,
  isAgentImportConversationPath,
  resetAgentImportFiles,
} from '../src/main/agent-import'

let fixtureRoot = ''

beforeEach(async () => {
  fixtureRoot = await mkdtemp(path.join(os.tmpdir(), 'astra-agent-import-'))
  runtime.appRoot = path.join(fixtureRoot, 'app')
  vi.stubEnv('ASTRA_WORKBUDDY_HOME', path.join(fixtureRoot, 'workbuddy'))
  vi.stubEnv('ASTRA_PI_HOME', path.join(fixtureRoot, 'pi-agent'))
  vi.stubEnv('ASTRA_QODER_HOME', path.join(fixtureRoot, 'qoder'))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(fixtureRoot, { recursive: true, force: true })
})

async function sourceDigest(source: AgentImportSource): Promise<string> {
  const files = source === 'workbuddy'
    ? [path.join(fixtureRoot, 'workbuddy', 'workbuddy.db'), path.join(fixtureRoot, 'workbuddy', 'projects', 'fixture', 'wb-one.jsonl')]
    : source === 'qoder'
      ? [path.join(fixtureRoot, 'qoder', 'main.sqlite')]
      : [path.join(fixtureRoot, 'pi-agent', 'sessions', '--tmp--', 'pi-one.jsonl')]
  const hash = createHash('sha256')
  for (const file of files) hash.update(await readFile(file))
  return hash.digest('hex')
}

async function importSelected(source: AgentImportSource, workspacePath: string, conversationId: string) {
  const data: { workspaces: Workspace[]; conversations: Conversation[] } = { workspaces: [], conversations: [] }
  const save = vi.fn(async () => {})
  const options: CodexImportOptions = {
    includeWorkspaces: true,
    includeConversations: true,
    selectedWorkspaces: [workspacePath],
    selectedConversationIds: [conversationId],
    selectedResources: { automations: [], memories: [], skills: [], mcpServers: [], plugins: [] },
  }
  const result = await importAgentSnapshot(source, data, save, options)
  return { data, save, result }
}

describe('Agent import adapters', () => {
  it('imports selectable WorkBuddy messages and preserves missing transcripts as metadata without modifying the source', async () => {
    const root = path.join(fixtureRoot, 'workbuddy')
    await mkdir(root, { recursive: true })
    const database = new DatabaseSync(path.join(root, 'workbuddy.db'))
    database.exec(`
      CREATE TABLE sessions (id TEXT, cwd TEXT, title TEXT, custom_title TEXT, model TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER, is_playground INTEGER);
      CREATE TABLE workspaces (path TEXT);
      INSERT INTO sessions VALUES ('wb-one', '/work/one', 'First', 'Chosen title', 'wb-model', 1760000000000, 1760000001000, NULL, 0);
      INSERT INTO sessions VALUES ('wb-two', '/work/two', 'Second', NULL, 'wb-model', 1760000000000, 1760000001000, NULL, 0);
      INSERT INTO workspaces VALUES ('/work/one');
      INSERT INTO workspaces VALUES ('/work/two');
    `)
    database.close()
    const transcripts = path.join(root, 'projects', 'fixture')
    await mkdir(transcripts, { recursive: true })
    await writeFile(path.join(transcripts, 'wb-one.jsonl'), `${[
      { type: 'session', id: 'event-one', sessionId: 'wb-one', timestamp: 1760000000000 },
      { id: 'wb-user', sessionId: 'wb-one', timestamp: 1760000000100, role: 'user', content: [{ type: 'text', text: 'Choose WorkBuddy' }] },
      { id: 'wb-assistant', sessionId: 'wb-one', timestamp: 1760000000200, role: 'assistant', content: [{ type: 'text', text: 'WorkBuddy answer' }, { type: 'tool_use', text: 'ignore tools' }] },
    ].map((record) => JSON.stringify(record)).join('\n')}\n`, 'utf8')
    const before = await sourceDigest('workbuddy')

    const detection = await detectAgentImport('workbuddy')
    expect(detection.available).toBe(true)
    expect(detection.allowedConversations).toBe(2)
    expect(detection.fullConversations).toBe(1)
    expect(detection.metadataOnlyConversations).toBe(1)
    expect(detection.warnings?.[0]).toContain('仅导入')
    expect(detection.conversationItems?.find((item) => item.id === 'wb-one')?.label).toBe('Chosen title')

    const { data, save, result } = await importSelected('workbuddy', '/work/one', 'wb-one')
    expect(result).toMatchObject({ imported: 1, updated: 0, unchanged: 0, failed: 0, fullConversations: 1, metadataOnlyConversations: 0 })
    expect(save).toHaveBeenCalledOnce()
    expect(data.conversations).toHaveLength(1)
    expect(data.conversations[0]).toMatchObject({ id: 'workbuddy:wb-one', source: 'workbuddy', title: 'Chosen title' })
    expect(data.conversations[0].messages.map((message) => [message.role, message.text])).toEqual([
      ['user', 'Choose WorkBuddy'],
      ['assistant', 'WorkBuddy answer'],
    ])
    expect(data.workspaces.map((workspace) => workspace.path)).toEqual(['/work/one'])
    expect(await sourceDigest('workbuddy')).toBe(before)

    const repeated = await importAgentSnapshot('workbuddy', data, save, {
      includeWorkspaces: true,
      includeConversations: true,
      selectedWorkspaces: ['/work/one'],
      selectedConversationIds: ['wb-one'],
    })
    expect(repeated).toMatchObject({ imported: 0, updated: 0, unchanged: 1, failed: 0 })
    expect(data.conversations).toHaveLength(1)
    expect(data.workspaces).toHaveLength(1)
    expect(await sourceDigest('workbuddy')).toBe(before)
    expect(isAgentImportConversationPath('workbuddy', data.conversations[0].sourcePath!)).toBe(true)
    expect(isAgentImportConversationPath('workbuddy', path.join(root, 'workbuddy.db'))).toBe(false)

    await resetAgentImportFiles('workbuddy')
    await expect(readFile(path.join(agentImportRoot('workbuddy'), 'conversations', 'anything.json'), 'utf8')).rejects.toThrow()
    expect(await sourceDigest('workbuddy')).toBe(before)
  })

  it('imports the selected Pi branch and skips malformed trailing data without touching the session file', async () => {
    const sessions = path.join(fixtureRoot, 'pi-agent', 'sessions', '--tmp--')
    await mkdir(sessions, { recursive: true })
    const records = [
      { type: 'session', version: 1, id: 'pi-one', timestamp: '2026-12-01T00:00:00.000Z', cwd: '/work/pi-one' },
      { type: 'message', id: 'm1', parentId: null, timestamp: '2026-12-01T00:00:01.000Z', message: { role: 'user', content: 'Choose Pi' } },
      { type: 'message', id: 'm2', parentId: 'm1', timestamp: '2026-12-01T00:00:02.000Z', message: { role: 'assistant', content: [{ type: 'text', text: 'Pi answer' }] } },
      { type: 'model_change', id: 'm3', parentId: 'm2', timestamp: '2026-12-01T00:00:03.000Z', modelId: 'pi-model' },
      { type: 'session_name', id: 'm4', parentId: 'm3', timestamp: '2026-12-01T00:00:04.000Z', name: 'Pi chosen title' },
    ]
    await writeFile(path.join(sessions, 'pi-one.jsonl'), `${records.map((record) => JSON.stringify(record)).join('\n')}\n{"broken"`, 'utf8')
    await mkdir(path.join(fixtureRoot, 'pi-agent', 'sessions', '--tmp-other--'), { recursive: true })
    await writeFile(path.join(fixtureRoot, 'pi-agent', 'sessions', '--tmp-other--', 'pi-two.jsonl'), `${JSON.stringify({ type: 'session', version: 1, id: 'pi-two', timestamp: '2026-12-01T00:00:00.000Z', cwd: '/work/pi-two' })}\n`, 'utf8')
    const before = await sourceDigest('pi')

    const detection = await detectAgentImport('pi')
    expect(detection.allowedConversations).toBe(2)
    expect(detection.fullConversations).toBe(1)
    expect(detection.metadataOnlyConversations).toBe(1)
    expect(detection.conversationItems?.find((item) => item.id === 'pi-one')?.label).toBe('Pi chosen title')

    const { data, result } = await importSelected('pi', '/work/pi-one', 'pi-one')
    expect(result).toMatchObject({ imported: 1, failed: 0, fullConversations: 1 })
    expect(data.conversations[0].model).toBe('pi-model')
    expect(data.conversations[0].messages.map((message) => [message.role, message.text])).toEqual([
      ['user', 'Choose Pi'],
      ['assistant', 'Pi answer'],
    ])
    expect(data.workspaces.map((workspace) => workspace.path)).toEqual(['/work/pi-one'])
    expect(await sourceDigest('pi')).toBe(before)
  })

  it('imports only selected Qoder text messages, ignores tool parts, and preserves the source database', async () => {
    const root = path.join(fixtureRoot, 'qoder')
    await mkdir(root, { recursive: true })
    const database = new DatabaseSync(path.join(root, 'main.sqlite'))
    database.exec(`
      CREATE TABLE workspaces (workspace_id TEXT, name TEXT, root_paths_json TEXT, deleted_at TEXT, archived INTEGER);
      CREATE TABLE chat_sessions (session_id TEXT, title TEXT, cwd TEXT, workspace_id TEXT, model TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT, archived INTEGER);
      CREATE TABLE chat_session_messages (session_id TEXT, message_id TEXT, role TEXT, payload_json TEXT, created_at TEXT, sequence INTEGER);
      INSERT INTO workspaces VALUES ('workspace-one', 'One', '["/work/qoder-one"]', NULL, 0);
      INSERT INTO workspaces VALUES ('workspace-two', 'Two', '["/work/qoder-two"]', NULL, 0);
      INSERT INTO chat_sessions VALUES ('qoder-one', 'Qoder first', '/work/qoder-one', 'workspace-one', 'qoder-model', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:02.000Z', NULL, 0);
      INSERT INTO chat_sessions VALUES ('qoder-two', 'Qoder second', '/work/qoder-two', 'workspace-two', 'qoder-model', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:02.000Z', NULL, 0);
      INSERT INTO chat_session_messages VALUES ('qoder-one', 'q-user', 'user', '{"parts":[{"type":"text","text":"Choose Qoder"}]}', '2026-12-01T00:00:01.000Z', 1);
      INSERT INTO chat_session_messages VALUES ('qoder-one', 'q-assistant', 'assistant', '{"parts":[{"type":"text","text":"Qoder answer"},{"type":"tool_use","text":"do not import"}]}', '2026-12-01T00:00:02.000Z', 2);
    `)
    database.close()
    const before = await sourceDigest('qoder')

    const detection = await detectAgentImport('qoder')
    expect(detection.available).toBe(true)
    expect(detection.allowedConversations).toBe(2)
    expect(detection.fullConversations).toBe(1)
    expect(detection.metadataOnlyConversations).toBe(1)

    const { data, result } = await importSelected('qoder', '/work/qoder-one', 'qoder-one')
    expect(result).toMatchObject({ imported: 1, failed: 0, fullConversations: 1 })
    expect(data.conversations[0].messages.map((message) => [message.role, message.text])).toEqual([
      ['user', 'Choose Qoder'],
      ['assistant', 'Qoder answer'],
    ])
    expect(data.workspaces.map((workspace) => workspace.path)).toEqual(['/work/qoder-one'])
    expect(await sourceDigest('qoder')).toBe(before)
  })

  it('marks only existing source workspace directories as available', async () => {
    const root = path.join(fixtureRoot, 'pi-agent')
    const existing = path.join(fixtureRoot, 'existing-workspace')
    const missing = path.join(fixtureRoot, 'missing-workspace')
    await mkdir(existing, { recursive: true })
    await mkdir(path.join(root, 'sessions', 'fixture'), { recursive: true })
    for (const [id, cwd] of [['pi-existing', existing], ['pi-missing', missing]] as const) {
      await writeFile(path.join(root, 'sessions', 'fixture', `${id}.jsonl`), `${JSON.stringify({
        type: 'session', version: 1, id, timestamp: '2026-12-01T00:00:00.000Z', cwd,
      })}\n`, 'utf8')
    }
    const detection = await detectAgentImport('pi')
    expect(detection.workspaceItems?.find((item) => item.path === existing)).toMatchObject({ available: true })
    expect(detection.workspaceItems?.find((item) => item.path === missing)).toMatchObject({ available: false })
    expect(detection.workspaceItems?.filter((item) => item.available)).toHaveLength(1)
  })

  it('fails an import instead of reporting success when a source is unavailable', async () => {
    for (const source of ['workbuddy', 'pi', 'qoder'] as const) {
      expect((await detectAgentImport(source)).available).toBe(false)
      await expect(importAgentSnapshot(source, { workspaces: [], conversations: [] }, async () => {})).rejects.toThrow('数据源不可用')
    }
  })
})
