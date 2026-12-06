import { app } from 'electron'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import type { AgentImportSource, ChatMessage, CodexDetection, CodexImportOptions, CodexImportProgress, CodexImportProgressPhase, CodexImportResult, CodexImportSummary, Conversation, Workspace } from '@shared/types'
import { isAllowedWorkspacePath } from './workspace-policy'
import { emptyAgentResources, publicResourceItems, readPiResources, readQoderResources, readWorkBuddyResources, writeAgentResourceSnapshot, type AgentResourceInventory } from './agent-resources'

export const AGENT_IMPORT_SOURCES: AgentImportSource[] = ['workbuddy', 'pi', 'qoder']

export const AGENT_IMPORT_LABELS: Record<AgentImportSource, string> = {
  workbuddy: 'WorkBuddy',
  pi: 'Pi',
  qoder: 'Qoder',
}

type AgentImportData = {
  workspaces: Workspace[]
  conversations: Conversation[]
  deletedConversationIds?: string[]
  restrictWorkspaces?: boolean
}

type AgentConversationRecord = {
  id: string
  title: string
  cwd: string
  model: string
  createdAt: string
  updatedAt: string
  preview: string
  messages: ChatMessage[]
  metadataOnly: boolean
}

type AgentSourceData = {
  available: boolean
  warnings: string[]
  workspaces: Array<{ path: string; name: string; conversations: number; available: boolean }>
  conversations: AgentConversationRecord[]
  resources: AgentResourceInventory
}

export function agentImportHome(source: AgentImportSource): string {
  if (source === 'workbuddy') return path.resolve(process.env.ASTRA_WORKBUDDY_HOME || path.join(os.homedir(), '.workbuddy'))
  if (source === 'pi') return path.resolve(process.env.ASTRA_PI_HOME || path.join(os.homedir(), '.pi', 'agent'))
  return path.resolve(process.env.ASTRA_QODER_HOME || path.join(os.homedir(), 'Library', 'Application Support', 'com.qodercn.app.stable'))
}

export function agentImportRoot(source: AgentImportSource): string {
  return path.join(app.getPath('userData'), 'imports', source)
}

export function isAgentImportConversationPath(source: AgentImportSource, filePath: string): boolean {
  const conversationsRoot = path.join(agentImportRoot(source), 'conversations')
  return isInside(conversationsRoot, path.resolve(filePath)) && filePath.endsWith('.json')
}

export async function resetAgentImportFiles(source: AgentImportSource): Promise<void> {
  await rm(agentImportRoot(source), { recursive: true, force: true })
}

export async function detectAgentImport(
  source: AgentImportSource,
  restrictWorkspaces = false,
  includeArchived = false,
): Promise<CodexDetection> {
  const data = await readAgentSource(source, includeArchived)
  const conversations = data.conversations.filter((conversation) => !restrictWorkspaces || isAllowedWorkspacePath(conversation.cwd))
  const allowedPaths = new Set(conversations.map((conversation) => path.resolve(conversation.cwd)))
  const workspaces = data.workspaces.filter((workspace) => !restrictWorkspaces || isAllowedWorkspacePath(workspace.path))
  const visibleWorkspaces = workspaces.map((workspace) => ({
    ...workspace,
    conversations: conversations.filter((conversation) => path.resolve(conversation.cwd) === path.resolve(workspace.path)).length,
  }))
  const fullConversations = conversations.filter((conversation) => !conversation.metadataOnly).length
  const metadataOnlyConversations = conversations.length - fullConversations
  return {
    available: data.available,
    conversations: data.conversations.length,
    allowedConversations: conversations.length,
    fullConversations,
    metadataOnlyConversations,
    workspaces: data.workspaces.length,
    allowedWorkspaces: visibleWorkspaces.filter((workspace) => workspace.available || allowedPaths.has(path.resolve(workspace.path))).length,
    automations: data.resources.automations.length,
    memories: data.resources.memories.length,
    skills: data.resources.skills.length,
    mcpServers: data.resources.mcpServers.length,
    plugins: data.resources.plugins.length,
    unavailableWorkspaces: visibleWorkspaces.filter((workspace) => !workspace.available).length,
    workspaceItems: visibleWorkspaces,
    conversationItems: conversations.map((conversation) => ({
      id: conversation.id,
      label: conversation.title,
      detail: conversation.preview,
      workspacePath: conversation.cwd,
    })),
    resourceItems: publicResourceItems(data.resources),
    warnings: data.warnings,
  }
}

export async function importAgentSnapshot(
  source: AgentImportSource,
  data: AgentImportData,
  save: () => Promise<void>,
  options: CodexImportOptions = {},
  onProgress: (progress: CodexImportProgress) => void = () => {},
): Promise<CodexImportResult> {
  const startedAt = new Date().toISOString()
  onProgress({ phase: 'preparing', current: 0, startedAt })
  const snapshotRoot = agentImportRoot(source)
  await mkdir(path.join(snapshotRoot, 'conversations'), { recursive: true })
  const sourceData = await readAgentSource(source, options.includeArchived === true)
  if (!sourceData.available) throw new Error(`${AGENT_IMPORT_LABELS[source]} 数据源不可用。`)
  const deletedIds = new Set(data.deletedConversationIds || [])
  const selectedPaths = options.selectedWorkspaces ? new Set(options.selectedWorkspaces.map((item) => path.resolve(item))) : null
  const selectedConversationIds = options.selectedConversationIds ? new Set(options.selectedConversationIds) : null
  const includeConversations = options.includeConversations !== false
  const includeWorkspaces = options.includeWorkspaces !== false
  const baseConversations = sourceData.conversations.filter((conversation) => (
    !deletedIds.has(conversationId(source, conversation.id))
    && (!data.restrictWorkspaces || isAllowedWorkspacePath(conversation.cwd))
  ))
  const conversations = !includeConversations ? [] : selectedConversationIds
    ? baseConversations.filter((conversation) => selectedConversationIds.has(conversation.id))
    : selectedPaths
      ? baseConversations.filter((conversation) => selectedPaths.has(path.resolve(conversation.cwd)))
      : baseConversations
  const requiredPaths = new Set(conversations.map((conversation) => path.resolve(conversation.cwd)))
  const workspaces = sourceData.workspaces.filter((workspace) => {
    const resolved = path.resolve(workspace.path)
    if (data.restrictWorkspaces && !isAllowedWorkspacePath(workspace.path)) return false
    if (requiredPaths.has(resolved)) return true
    return includeWorkspaces && (!selectedPaths || selectedPaths.has(resolved))
  })
  const importedWorkspaces = new Map<string, Workspace>()
  let imported = 0
  let updated = 0
  let unchanged = 0
  let failed = 0
  let fullConversations = 0
  let metadataOnlyConversations = 0
  const total = conversations.length + workspaces.length + 2
  let completed = 0
  const report = (phase: CodexImportProgressPhase, phaseCurrent: number, phaseTotal: number) => {
    onProgress({ phase, current: completed, total, phaseCurrent, phaseTotal, startedAt })
  }

  for (const [index, workspace] of workspaces.entries()) {
    const workspaceId = agentWorkspaceId(source, workspace.path)
    const existing = data.workspaces.find((item) => item.id === workspaceId)
    const next: Workspace = existing ? {
      ...existing,
      path: workspace.path,
      name: existing.nameCustomized ? existing.name : workspace.name,
      available: workspace.available,
    } : {
      id: workspaceId,
      path: workspace.path,
      name: workspace.name,
      available: workspace.available,
      retainEmpty: true,
    }
    if (!existing) data.workspaces.push(next)
    importedWorkspaces.set(path.resolve(workspace.path), next)
    completed += 1
    report('workspaces', index + 1, workspaces.length)
  }

  for (const [index, conversation] of conversations.entries()) {
    const id = conversationId(source, conversation.id)
    const existing = data.conversations.find((item) => item.id === id)
    try {
      if (existing && (existing.runtimeId || existing.astraSnapshotPath || existing.contextSeeded)) {
        unchanged += 1
      } else if (existing && existing.updatedAt === conversation.updatedAt && existing.snapshotMessageCount === conversation.messages.length) {
        unchanged += 1
      } else {
        const workspacePath = path.resolve(conversation.cwd)
        let workspace = importedWorkspaces.get(workspacePath)
        if (!workspace) {
          const workspaceId = agentWorkspaceId(source, conversation.cwd)
          workspace = data.workspaces.find((item) => item.id === workspaceId)
          if (!workspace) {
            workspace = {
              id: workspaceId,
              path: conversation.cwd,
              name: workspaceName(conversation.cwd),
              available: await fileExists(conversation.cwd),
              retainEmpty: true,
            }
            data.workspaces.push(workspace)
          }
          importedWorkspaces.set(workspacePath, workspace)
        }
        const snapshotPath = path.join(snapshotRoot, 'conversations', `${safeId(conversation.id)}.json`)
        await writeJson(snapshotPath, {
          source,
          sourceId: conversation.id,
          workspacePath: conversation.cwd,
          title: conversation.title,
          model: conversation.model,
          createdAt: conversation.createdAt,
          updatedAt: conversation.updatedAt,
          messages: conversation.messages,
          metadataOnly: conversation.metadataOnly,
        })
        const next: Conversation = {
          ...(existing || {}),
          id,
          workspaceId: workspace.id,
          title: conversation.title,
          model: conversation.model,
          messages: conversation.messages,
          snapshotMessageCount: conversation.messages.length,
          messageCount: conversation.messages.length,
          preview: conversation.preview,
          createdAt: conversation.createdAt,
          updatedAt: conversation.updatedAt,
          source,
          sourcePath: snapshotPath,
          lastUserMessageAt: lastUserMessageAt(conversation.messages) || conversation.updatedAt,
        }
        if (existing) {
          Object.assign(existing, next)
          updated += 1
        } else {
          data.conversations.unshift(next)
          imported += 1
        }
      }
      if (conversation.metadataOnly) metadataOnlyConversations += 1
      else fullConversations += 1
    } catch {
      failed += 1
    }
    completed += 1
    report('conversations', index + 1, conversations.length)
  }

  const resourceResult = await writeAgentResourceSnapshot(source, snapshotRoot, agentImportHome(source), sourceData.resources, options)
  completed += 1
  report('resources', 1, 1)
  data.conversations.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  await save()
  completed += 1
  report('saving', 1, 1)
  onProgress({ phase: 'completed', current: total, total, phaseCurrent: 1, phaseTotal: 1, startedAt })
  const summary: CodexImportSummary = {
    importedAt: new Date().toISOString(),
    conversations: conversations.length,
    fullConversations,
    metadataOnlyConversations,
    workspaces: workspaces.length,
    automations: resourceResult.counts.automations,
    memories: resourceResult.counts.memories,
    skills: resourceResult.counts.skills,
    mcpServers: resourceResult.counts.mcpServers,
    plugins: resourceResult.counts.plugins,
    unavailableWorkspaces: workspaces.filter((workspace) => !workspace.available).length,
    resources: {
      ...resourceResult.activation,
      warnings: [...sourceData.warnings, ...resourceResult.activation.warnings],
    },
  }
  return { ...summary, imported, updated, unchanged, failed }
}

async function readAgentSource(source: AgentImportSource, includeArchived: boolean): Promise<AgentSourceData> {
  if (source === 'workbuddy') return readWorkBuddySource()
  if (source === 'pi') return readPiSource()
  return readQoderSource(includeArchived)
}

async function readWorkBuddySource(): Promise<AgentSourceData> {
  const root = agentImportHome('workbuddy')
  const databasePath = path.join(root, 'workbuddy.db')
  if (!await fileExists(databasePath)) return emptySource()
  const transcriptFiles: string[] = []
  const projectsRoot = path.join(root, 'projects')
  for (const directory of await readdir(projectsRoot, { withFileTypes: true }).catch(() => [])) {
    if (!directory.isDirectory()) continue
    for (const file of await readdir(path.join(projectsRoot, directory.name), { withFileTypes: true }).catch(() => [])) {
      if (file.isFile() && file.name.endsWith('.jsonl')) transcriptFiles.push(path.join(projectsRoot, directory.name, file.name))
    }
  }
  return withReadOnlyDatabase(databasePath, async (database) => {
    const sessions = database.prepare(`
      SELECT id, cwd, title, custom_title, model, created_at, updated_at
      FROM sessions
      WHERE deleted_at IS NULL AND COALESCE(is_playground, 0) = 0
      ORDER BY updated_at DESC
    `).all() as Array<Record<string, unknown>>
    const conversations = await Promise.all(sessions.map(async (row) => {
      const id = stringValue(row.id) || ''
      const transcript = transcriptFiles.find((file) => path.basename(file).includes(id))
      const messages = transcript ? await readWorkBuddyMessages(transcript, id) : []
      const title = stringValue(row.custom_title) || stringValue(row.title) || 'WorkBuddy 会话'
      return {
        id,
        title,
        cwd: path.resolve(stringValue(row.cwd) || root),
        model: stringValue(row.model) || 'WorkBuddy',
        createdAt: toIso(row.created_at),
        updatedAt: toIso(row.updated_at),
        preview: messages.find((message) => message.role === 'user')?.text.slice(0, 160) || title,
        messages,
        metadataOnly: messages.length === 0,
      }
    }))
    const workspaceRows = database.prepare('SELECT path FROM workspaces').all() as Array<Record<string, unknown>>
    const paths = new Set([...workspaceRows.map((row) => stringValue(row.path) || ''), ...conversations.map((conversation) => conversation.cwd)])
    const metadataOnly = conversations.filter((conversation) => conversation.metadataOnly).length
    return {
      available: true,
      warnings: metadataOnly ? [`${metadataOnly} 条 WorkBuddy 会话未找到可映射的本地正文，仅导入元数据。`] : [],
      workspaces: await buildWorkspaceItems([...paths]),
      conversations: conversations.filter((conversation) => conversation.id),
      resources: await readWorkBuddyResources(root, database),
    }
  })
}

async function readWorkBuddyMessages(filePath: string, sessionId: string): Promise<ChatMessage[]> {
  const messages: ChatMessage[] = []
  const lines = createInterface({ input: createReadStream(filePath, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of lines) {
    if (!line.trim()) continue
    try {
      const record = JSON.parse(line) as Record<string, unknown>
      if (stringValue(record.sessionId) && stringValue(record.sessionId) !== sessionId) continue
      const role = stringValue(record.role)
      if (role !== 'user' && role !== 'assistant') continue
      const text = messageText(record.content)
      if (!text) continue
      messages.push({
        id: stringValue(record.id) || `${sessionId}-${messages.length + 1}`,
        role,
        text,
        createdAt: toIso(record.timestamp),
        status: 'completed',
        tools: [],
      })
    } catch {
      // Preserve readable history when a trailing record is incomplete.
    }
  }
  return messages
}

async function readPiSource(): Promise<AgentSourceData> {
  const sessionsRoot = path.join(agentImportHome('pi'), 'sessions')
  if (!await fileExists(sessionsRoot)) return emptySource()
  const conversations: AgentConversationRecord[] = []
  const directories = await readdir(sessionsRoot, { withFileTypes: true })
  for (const directory of directories) {
    if (!directory.isDirectory()) continue
    const files = await readdir(path.join(sessionsRoot, directory.name), { withFileTypes: true })
    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith('.jsonl')) continue
      const conversation = await readPiConversation(path.join(sessionsRoot, directory.name, file.name))
      if (conversation) conversations.push(conversation)
    }
  }
  conversations.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  return {
    available: true,
    warnings: [],
    workspaces: await buildWorkspaceItems(conversations.map((conversation) => conversation.cwd)),
    conversations,
    resources: await readPiResources(agentImportHome('pi')),
  }
}

async function readPiConversation(filePath: string): Promise<AgentConversationRecord | null> {
  const records: Array<Record<string, unknown>> = []
  let header: Record<string, unknown> | null = null
  const lines = createInterface({ input: createReadStream(filePath, { encoding: 'utf8' }), crlfDelay: Infinity })
  for await (const line of lines) {
    if (!line.trim()) continue
    try {
      const record = JSON.parse(line) as Record<string, unknown>
      if (record.type === 'session') header = record
      else records.push(record)
    } catch {
      // Ignore an incomplete trailing write without treating earlier records as failed.
    }
  }
  if (!header) return null
  const byId = new Map<string, Record<string, unknown>>()
  for (const record of records) {
    const id = stringValue(record.id)
    if (id) byId.set(id, record)
  }
  const branch: Array<Record<string, unknown>> = []
  const visited = new Set<string>()
  let current = [...byId.values()].at(-1)
  while (current) {
    const id = stringValue(current.id)
    if (id && visited.has(id)) break
    if (id) visited.add(id)
    branch.unshift(current)
    const parentId = stringValue(current.parentId)
    current = parentId ? byId.get(parentId) : undefined
  }
  const messages = branch.filter((record) => record.type === 'message').flatMap((record) => {
    const message = asRecord(record.message)
    const role = stringValue(message?.role)
    if (!message || (role !== 'user' && role !== 'assistant')) return []
    const text = messageText(message.content)
    if (!text) return []
    return [{
      id: `${stringValue(record.id) || safeId(text)}-message`,
      role: role as 'user' | 'assistant',
      text,
      createdAt: toIso(record.timestamp || message.timestamp),
      status: 'completed' as const,
      tools: [],
    }]
  })
  const named = [...records].reverse().find((record) => record.type === 'session_name' || record.type === 'name')
  const firstUser = messages.find((message) => message.role === 'user')?.text || ''
  const title = stringValue(named?.name) || stringValue(named?.title) || firstUser.split('\n')[0].slice(0, 80) || 'Pi 会话'
  const modelChange = [...branch].reverse().find((record) => record.type === 'model_change')
  const id = stringValue(header.id) || path.basename(filePath, '.jsonl')
  const updatedAt = toIso(records.at(-1)?.timestamp || header.timestamp)
  return {
    id,
    title,
    cwd: path.resolve(stringValue(header.cwd) || os.homedir()),
    model: stringValue(modelChange?.modelId) || 'Pi',
    createdAt: toIso(header.timestamp),
    updatedAt,
    preview: firstUser.slice(0, 160) || title,
    messages,
    metadataOnly: messages.length === 0,
  }
}

async function readQoderSource(includeArchived: boolean): Promise<AgentSourceData> {
  const root = agentImportHome('qoder')
  const databasePath = path.join(root, 'main.sqlite')
  if (!await fileExists(databasePath)) return emptySource()
  return withReadOnlyDatabase(databasePath, async (database) => {
    const workspaceRows = database.prepare(`
      SELECT workspace_id, name, root_paths_json
      FROM workspaces
      WHERE deleted_at IS NULL AND COALESCE(archived, 0) = 0
    `).all() as Array<Record<string, unknown>>
    const workspacePaths = new Map<string, string[]>()
    const paths = new Set<string>()
    for (const row of workspaceRows) {
      const roots = stringArray(row.root_paths_json).map((item) => path.resolve(item))
      const id = stringValue(row.workspace_id) || ''
      if (id) workspacePaths.set(id, roots)
      for (const rootPath of roots) paths.add(rootPath)
    }
    const rows = database.prepare(`
      SELECT session_id, title, cwd, workspace_id, model, created_at, updated_at
      FROM chat_sessions
      WHERE deleted_at IS NULL ${includeArchived ? '' : 'AND COALESCE(archived, 0) = 0'}
      ORDER BY updated_at DESC
    `).all() as Array<Record<string, unknown>>
    const conversations = rows.map((row) => {
      const sessionId = stringValue(row.session_id) || ''
      const roots = workspacePaths.get(stringValue(row.workspace_id) || '') || []
      const cwd = path.resolve(stringValue(row.cwd) || roots[0] || root)
      paths.add(cwd)
      const title = stringValue(row.title) || 'Qoder 会话'
      const messages = readQoderMessages(database, sessionId)
      return {
        id: sessionId,
        title,
        cwd,
        model: stringValue(row.model) || 'Qoder',
        createdAt: toIso(row.created_at),
        updatedAt: toIso(row.updated_at),
        preview: messages.find((message) => message.role === 'user')?.text.slice(0, 160) || title,
        messages,
        metadataOnly: messages.length === 0,
      }
    }).filter((conversation) => conversation.id)
    return {
      available: true,
      warnings: [],
      workspaces: await buildWorkspaceItems([...paths]),
      conversations,
      resources: await readQoderResources(root, database),
    }
  })
}

function readQoderMessages(database: DatabaseSync, sessionId: string): ChatMessage[] {
  if (!sessionId) return []
  const rows = database.prepare(`
    SELECT message_id, role, payload_json, created_at
    FROM chat_session_messages
    WHERE session_id = ?
    ORDER BY sequence ASC, created_at ASC
  `).all(sessionId) as Array<Record<string, unknown>>
  return rows.flatMap((row) => {
    const role = stringValue(row.role)
    if (role !== 'user' && role !== 'assistant') return []
    const payload = parseRecord(row.payload_json)
    const parts = Array.isArray(payload?.parts) ? payload.parts : []
    const text = parts.map((part) => {
      const record = asRecord(part)
      return record && stringValue(record.type) === 'text' ? stringValue(record.text) || '' : ''
    }).filter(Boolean).join('\n').trim()
    if (!text) return []
    return [{
      id: stringValue(row.message_id) || `${sessionId}-${safeId(text)}`,
      role,
      text,
      createdAt: toIso(row.created_at),
      status: 'completed' as const,
      tools: [],
    }]
  })
}

async function buildWorkspaceItems(paths: string[]): Promise<Array<{ path: string; name: string; conversations: number; available: boolean }>> {
  return Promise.all([...new Set(paths.filter(Boolean).map((item) => path.resolve(item)))].map(async (workspacePath) => ({
    path: workspacePath,
    name: workspaceName(workspacePath),
    conversations: 0,
    available: await fileExists(workspacePath),
  })))
}

function agentWorkspaceId(source: AgentImportSource, workspacePath: string): string {
  return `${source}:workspace:${createHash('sha256').update(path.resolve(workspacePath)).digest('hex').slice(0, 20)}`
}

function conversationId(source: AgentImportSource, sourceId: string): string {
  return `${source}:${sourceId}`
}

function emptySource(): AgentSourceData {
  return { available: false, warnings: [], workspaces: [], conversations: [], resources: emptyAgentResources() }
}

async function withReadOnlyDatabase<T>(databasePath: string, read: (database: DatabaseSync) => T | Promise<T>): Promise<T> {
  const database = new DatabaseSync(databasePath, { readOnly: true })
  try {
    database.exec('PRAGMA query_only = ON')
    return await read(database)
  } finally {
    database.close()
  }
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

export async function readAgentConversationSnapshot(source: AgentImportSource, filePath: string): Promise<{
  source: AgentImportSource
  sourceId: string
  workspacePath: string
  title: string
  model: string
  createdAt: string
  updatedAt: string
  messages: ChatMessage[]
  metadataOnly: boolean
} | null> {
  if (!isAgentImportConversationPath(source, filePath)) return null
  try {
    const record = asRecord(JSON.parse(await readFile(filePath, 'utf8')))
    const sourceId = stringValue(record?.sourceId)
    if (!record || record.source !== source || !sourceId) return null
    return {
      source,
      sourceId,
      workspacePath: stringValue(record.workspacePath) || '',
      title: stringValue(record.title) || '',
      model: stringValue(record.model) || '',
      createdAt: toIso(record.createdAt),
      updatedAt: toIso(record.updatedAt),
      messages: Array.isArray(record.messages) ? record.messages as ChatMessage[] : [],
      metadataOnly: record.metadataOnly === true,
    }
  } catch {
    return null
  }
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  const temporary = `${filePath}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(temporary, filePath)
}

function messageText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!Array.isArray(value)) return ''
  return value.map((item) => {
    const record = asRecord(item)
    return !record || (stringValue(record.type) && stringValue(record.type) !== 'text') ? '' : stringValue(record.text) || ''
  }).filter(Boolean).join('\n').trim()
}

function lastUserMessageAt(messages: ChatMessage[]): string | undefined {
  return [...messages].reverse().find((message) => message.role === 'user')?.createdAt
}

function workspaceName(workspacePath: string): string {
  return path.basename(workspacePath) || workspacePath
}

function safeId(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32)
}

function toIso(value: unknown): string {
  if (typeof value === 'string' && value.trim()) {
    const date = new Date(value)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  const numeric = Number(value)
  if (Number.isFinite(numeric) && numeric > 0) {
    const milliseconds = numeric < 1_000_000_000_000 ? numeric * 1000 : numeric
    const date = new Date(milliseconds)
    if (!Number.isNaN(date.getTime())) return date.toISOString()
  }
  return new Date(0).toISOString()
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
  if (typeof value !== 'string') return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function parseRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string') return asRecord(value)
  try {
    return asRecord(JSON.parse(value))
  } catch {
    return null
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}
