import { createHash } from 'node:crypto'
import { chmod, mkdir, unlink, writeFile } from 'node:fs/promises'
import net from 'node:net'
import path from 'node:path'
import type { CollaborationTask, Conversation, ConversationReference, RoleMemoryInput, ScheduledTaskPermissionMode, ScheduledTaskSchedule, WorkspaceTaskTemplateInput } from '@shared/types'
import { assertValidSchedule } from './task-schedule'

export const MAX_COLLABORATION_DEPTH = 3
export const MAX_COLLABORATION_INSTRUCTION_CHARS = 12_000
const MAX_SOCKET_FRAME_CHARS = 64 * 1024

export type CollaborationCommand = 'list' | 'read' | 'dispatch' | 'dispatch-write' | 'agents' | 'dispatch-agent' | 'send' | 'status' | 'schedule' | 'template' | 'role-memory'

export interface CollaborationRequest {
  originConversationId: string
  sessionToken: string
  command: CollaborationCommand
  args: string[]
  requestId: string
}

type CollaborationHandler = (request: CollaborationRequest) => Promise<unknown>

export function collaborationInstructions(): string {
  return [
    '<conversation_collaboration>',
    '当前工作区的其他对话可以通过本机协作命令读取或派发任务。仅在用户明确要求了解其他对话、协作或派发时使用，不要自行互派。',
    '命令："$ASTRA_DESKTOP_COLLABORATION_CLI" list',
    '读取："$ASTRA_DESKTOP_COLLABORATION_CLI" read <conversationId>',
    '新建子任务："$ASTRA_DESKTOP_COLLABORATION_CLI" dispatch <instruction>',
    '新建可写子任务（独立 Git worktree）："$ASTRA_DESKTOP_COLLABORATION_CLI" dispatch-write <instruction>',
    '列出允许协作调用的 Agent："$ASTRA_DESKTOP_COLLABORATION_CLI" agents',
    '调用 Agent："$ASTRA_DESKTOP_COLLABORATION_CLI" dispatch-agent <agentId> <instruction>',
    '明确续聊："$ASTRA_DESKTOP_COLLABORATION_CLI" send <conversationId> <instruction>',
    '查询派发结果："$ASTRA_DESKTOP_COLLABORATION_CLI" status <taskId>',
    '派发子任务默认使用 dispatch。只有用户明确指定已有对话时，才用 list 核对目标并通过 send 续聊。最多三层协作。发生响应丢失时，用同一个 --request-id 重试，避免重复创建。完成后向用户报告 taskId 和状态。',
    '仅在用户要求管理定时任务时，使用以下命令在当前工作区操作。无需编辑配置文件、重启应用或使用桌面自动化。',
    '查询："$ASTRA_DESKTOP_COLLABORATION_CLI" schedule list',
    '新建："$ASTRA_DESKTOP_COLLABORATION_CLI" schedule create \'{"name":"每小时检查","prompt":"检查并汇报","schedule":{"kind":"interval","everyMinutes":60}}\'',
    '更新（先查询 ID）："$ASTRA_DESKTOP_COLLABORATION_CLI" schedule update <taskId> \'{"enabled":true,"schedule":{"kind":"interval","everyMinutes":60}}\'',
    '权限（仅在用户明确要求时修改）：定时任务统一自动审批，新建默认 {"permissionMode":"auto"}；兼容输入 prompt，保存时也会规范化为 auto。plan 和 deny 仍分别用于只读规划和禁止工具。设置 auto、重新启用或修改现有 auto 任务的内容或排程，需要用户先为当前对话手动开启自动审批或完全访问。',
    '也支持每天 {"kind":"daily","time":"09:00"} 和每周 {"kind":"weekly","dayOfWeek":1,"time":"09:00"}（周日为 0）。新任务默认启用，间隔任务可指定带时区的 anchorAt。只在成功返回后报告设置结果，说明 taskId、启用状态和 nextRunAt。超时后先查询，确认未提交再重试。',
    '仅在用户要求配置当前工作区时，使用以下命令。无需编辑私有文件、重启应用或操作桌面。写命令必须基于用户确认的内容，保存后再次 list 核对；失败不得报告成功。',
    '模板查询："$ASTRA_DESKTOP_COLLABORATION_CLI" template list',
    '模板新建："$ASTRA_DESKTOP_COLLABORATION_CLI" template create \'{"name":"只读验收","steps":"1. 读取指定文件","roles":"","access":"read-only","deliverables":"附证据的结论"}\'',
    '模板更新／删除：template update <templateId> <JSON>；template delete <templateId>。更新只需传要修改的字段。',
    '角色记忆查询："$ASTRA_DESKTOP_COLLABORATION_CLI" role-memory list',
    '角色记忆保存："$ASTRA_DESKTOP_COLLABORATION_CLI" role-memory save \'{"roleKey":"project:role-id","sourceConversationId":"...","sourceMessageId":"...","steps":"...","acceptance":"...","delivery":"..."}\'',
    '历史来源缺少 exitCode 时会列在 legacySources。只有用户明确确认具体来源后，才能在 save JSON 中加 "confirmLegacySource":true；保存记录会标记 user-confirmed-legacy，不能伪造已观察到的成功退出。',
    '角色记忆删除：role-memory delete <roleKey>。所有配置仅作用于当前账号和当前工作区，plan/deny 或只读协作任务不得写入。',
    '</conversation_collaboration>',
  ].join('\n')
}

type ScheduleFields = {
  name?: string
  prompt?: string
  enabled?: boolean
  permissionMode?: ScheduledTaskPermissionMode
  schedule?: ScheduledTaskSchedule
}
type ScheduleCommand = { action: 'list' }
  | { action: 'create'; input: ScheduleFields & { name: string; prompt: string; permissionMode: ScheduledTaskPermissionMode; schedule: ScheduledTaskSchedule } }
  | { action: 'update'; id: string; input: ScheduleFields }

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function isSchedulePermissionMode(value: unknown): value is ScheduledTaskPermissionMode {
  return value === 'plan' || value === 'deny' || value === 'prompt' || value === 'auto'
}

export function parseScheduleCommand(args: string[], now = new Date()): ScheduleCommand {
  const [action, first, second] = args
  if (action === 'list' && args.length === 1) return { action }
  const validCreate = action === 'create' && args.length === 2
  const validUpdate = action === 'update' && args.length === 3 && typeof first === 'string' && Boolean(first.trim())
  if (!validCreate && !validUpdate) throw new Error('用法：schedule list、schedule create <JSON> 或 schedule update <taskId> <JSON>。')
  let raw: unknown
  try {
    raw = JSON.parse(validCreate ? first : second)
  } catch {
    throw new Error('定时任务参数必须是有效的 JSON 对象。')
  }
  if (!isRecord(raw) || Object.keys(raw).length === 0
    || Object.keys(raw).some((key) => !['name', 'prompt', 'enabled', 'permissionMode', 'schedule'].includes(key))) {
    throw new Error('定时任务参数支持 name、prompt、enabled、permissionMode 和 schedule。')
  }
  const { name, prompt, enabled, permissionMode } = raw
  if (name !== undefined && (typeof name !== 'string' || !name.trim())) throw new Error('定时任务名称不能为空。')
  if (prompt !== undefined && (typeof prompt !== 'string' || !prompt.trim())) throw new Error('定时任务内容不能为空。')
  if (enabled !== undefined && typeof enabled !== 'boolean') throw new Error('enabled 必须是布尔值。')
  if (permissionMode !== undefined && !isSchedulePermissionMode(permissionMode)) {
    throw new Error('定时任务 permissionMode 支持 plan、deny、prompt 和 auto。')
  }
  let { schedule } = raw
  if (isRecord(schedule) && schedule.kind === 'interval' && schedule.anchorAt === undefined) {
    schedule = { ...schedule, anchorAt: now.toISOString() }
  }
  if (schedule !== undefined) assertValidSchedule(schedule)
  if (action === 'create') {
    if (!name || !prompt || !schedule) throw new Error('新建定时任务需要 name、prompt 和 schedule。')
    return { action, input: { name, prompt, enabled, permissionMode: permissionMode ?? 'auto', schedule } }
  }
  return { action: 'update', id: first, input: {
    ...(name === undefined ? {} : { name }),
    ...(prompt === undefined ? {} : { prompt }),
    ...(enabled === undefined ? {} : { enabled }),
    ...(permissionMode === undefined ? {} : { permissionMode }),
    ...(schedule === undefined ? {} : { schedule }),
  } }
}

export type WorkspaceTemplateCommand = { action: 'list' }
  | { action: 'create'; input: WorkspaceTaskTemplateInput }
  | { action: 'update'; id: string; input: Partial<WorkspaceTaskTemplateInput> }
  | { action: 'delete'; id: string }

export function parseWorkspaceTemplateCommand(args: string[]): WorkspaceTemplateCommand {
  const [action, first, second] = args
  if (action === 'list' && args.length === 1) return { action }
  if (action === 'delete' && args.length === 2 && first?.trim()) return { action, id: first }
  const validCreate = action === 'create' && args.length === 2
  const validUpdate = action === 'update' && args.length === 3 && Boolean(first?.trim())
  if (!validCreate && !validUpdate) throw new Error('用法：template list、create <JSON>、update <templateId> <JSON> 或 delete <templateId>。')
  let raw: unknown
  try { raw = JSON.parse(validCreate ? first : second) } catch { throw new Error('任务模板参数必须是有效的 JSON 对象。') }
  if (!isRecord(raw) || Object.keys(raw).length === 0
    || Object.keys(raw).some((key) => !['name', 'steps', 'roles', 'access', 'deliverables'].includes(key))) {
    throw new Error('任务模板参数支持 name、steps、roles、access 和 deliverables。')
  }
  for (const key of ['name', 'steps', 'roles', 'deliverables'] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') throw new Error(`任务模板 ${key} 必须是字符串。`)
  }
  if (raw.access !== undefined && raw.access !== 'read-only' && raw.access !== 'workspace') throw new Error('任务模板 access 支持 read-only 或 workspace。')
  if (action === 'create' && (typeof raw.name !== 'string' || !raw.name.trim() || typeof raw.steps !== 'string' || !raw.steps.trim()
    || (raw.access !== 'read-only' && raw.access !== 'workspace'))) throw new Error('新建任务模板需要 name、steps 和 access。')
  return action === 'create'
    ? { action, input: { name: raw.name as string, steps: raw.steps as string, roles: typeof raw.roles === 'string' ? raw.roles : '', access: raw.access as 'read-only' | 'workspace', deliverables: typeof raw.deliverables === 'string' ? raw.deliverables : '' } }
    : { action: 'update', id: first, input: raw as Partial<WorkspaceTaskTemplateInput> }
}

export type RoleMemoryCommand = { action: 'list' }
  | { action: 'save'; input: RoleMemoryInput & { roleKey: string; confirmLegacySource?: boolean } }
  | { action: 'delete'; roleKey: string }

export function parseRoleMemoryCommand(args: string[]): RoleMemoryCommand {
  const [action, first] = args
  if (action === 'list' && args.length === 1) return { action }
  if (action === 'delete' && args.length === 2 && first?.trim()) return { action, roleKey: first }
  if (action !== 'save' || args.length !== 2) throw new Error('用法：role-memory list、save <JSON> 或 delete <roleKey>。')
  let raw: unknown
  try { raw = JSON.parse(first) } catch { throw new Error('角色记忆参数必须是有效的 JSON 对象。') }
  const required = ['roleKey', 'sourceConversationId', 'sourceMessageId', 'steps', 'acceptance', 'delivery'] as const
  if (!isRecord(raw) || Object.keys(raw).some((key) => ![...required, 'confirmLegacySource'].includes(key))) {
    throw new Error('角色记忆参数包含不支持的字段。')
  }
  if (required.some((key) => typeof raw[key] !== 'string' || !(raw[key] as string).trim())) throw new Error('角色记忆需要完整的角色、来源、执行步骤、验收标准和交付格式。')
  if (raw.confirmLegacySource !== undefined && typeof raw.confirmLegacySource !== 'boolean') throw new Error('confirmLegacySource 必须是布尔值。')
  return { action, input: raw as RoleMemoryInput & { roleKey: string; confirmLegacySource?: boolean } }
}

export function referencedConversationsPrompt(references: readonly ConversationReference[], prompt: string): string {
  const context = references.map((reference) => [
    `会话：${reference.title}`,
    `工作区：${reference.workspaceName}`,
    `来源更新时间：${reference.sourceUpdatedAt}`,
    reference.summary,
  ].join('\n')).join('\n\n')
  return [
    '以下是你主动加入当前对话的其他会话最新摘要。把它们作为协作上下文，不要假设已读取完整原文。',
    '<referenced_conversations>',
    context,
    '</referenced_conversations>',
    '<new_user_message>',
    prompt,
    '</new_user_message>',
  ].join('\n')
}

export function collaborationInstructionPrompt(task: CollaborationTask, originTitle: string): string {
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  return [
    `对话“${escape(originTitle)}”向你派发了一个协作任务。请独立完成任务；结果会自动回传，不需要再次调用协作命令回复来源。`,
    `<collaboration_task id="${escape(task.id)}" depth="${task.depth}">`,
    escape(task.instruction),
    '</collaboration_task>',
  ].join('\n')
}

export function collaborationContinuationPrompt(task: CollaborationTask, targetTitle: string, prompt: string): string {
  return [
    '用户已主动把一次完成的协作结果交给你审阅。请评价结果、指出问题并继续完成必要工作，不要再次调用协作命令回复来源。',
    `<collaboration_review task="${task.id}" target="${targetTitle}">`,
    `<original_instruction>${task.instruction}</original_instruction>`,
    `<result>${task.result || task.error || '目标对话已完成，但没有文字结果。'}</result>`,
    `<user_request>${prompt}</user_request>`,
    '</collaboration_review>',
  ].join('\n')
}

export function validateCollaborationDispatch(
  origin: Conversation | undefined,
  target: Conversation | undefined,
  instruction: string,
  tasks: readonly CollaborationTask[],
): number {
  if (!origin || !target) throw new Error('来源或目标对话不存在。')
  if (origin.id === target.id) throw new Error('不能向当前对话自己派发任务。')
  if (origin.workspaceId !== target.workspaceId) throw new Error('只能在同一工作区内派发任务。')
  if (target.archivedAt) throw new Error('请先恢复目标对话，再派发任务。')
  if (target.subagent || target.sideTask) throw new Error('侧边任务和子智能体不能作为派发目标。')
  if (target.resumeUnavailable) throw new Error('目标对话当前无法续聊。')
  const normalized = instruction.trim()
  if (!normalized) throw new Error('派发内容不能为空。')
  if (normalized.length > MAX_COLLABORATION_INSTRUCTION_CHARS) throw new Error('派发内容不能超过 12000 个字符。')
  const originDepth = tasks.filter((task) => task.targetConversationId === origin.id && task.status !== 'failed' && task.status !== 'interrupted')
    .reduce((depth, task) => Math.max(depth, task.depth), 0)
  if (originDepth + 1 > MAX_COLLABORATION_DEPTH) throw new Error('协作最多支持三层，请在原对话中直接继续。')
  return originDepth + 1
}

export function conversationReadout(conversation: Conversation, running: boolean, limit = 24) {
  const messages = conversation.messages.slice(-Math.max(1, Math.min(100, limit))).map((message) => ({
    id: message.id,
    role: message.role,
    status: message.status,
    createdAt: message.createdAt,
    collaborationTaskId: message.collaborationTaskId,
    text: message.text.slice(0, 4_000),
    tools: message.tools.map((tool) => ({ name: tool.name, status: tool.status, description: tool.description.slice(0, 500) })),
  }))
  return {
    conversationId: conversation.id,
    workspaceId: conversation.workspaceId,
    title: conversation.title,
    updatedAt: conversation.updatedAt,
    running,
    archived: Boolean(conversation.archivedAt),
    messages,
    truncated: conversation.messages.length > messages.length,
  }
}

export function conversationListItem(conversation: Conversation, running: boolean) {
  const latest = conversation.messages.at(-1)
  return {
    conversationId: conversation.id,
    workspaceId: conversation.workspaceId,
    title: conversation.title,
    updatedAt: conversation.updatedAt,
    running,
    archived: Boolean(conversation.archivedAt),
    latest: latest ? {
      role: latest.role,
      status: latest.status,
      text: latest.text.slice(0, 240),
    } : null,
  }
}

export class ConversationCollaborationServer {
  private server: net.Server | null = null

  constructor(
    readonly socketPath: string,
    private readonly handler: CollaborationHandler,
    private readonly onError: (error: Error) => void = () => undefined,
  ) {}

  async start(): Promise<void> {
    if (this.server) return
    await mkdir(path.dirname(this.socketPath), { recursive: true })
    await unlink(this.socketPath).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
    })
    const server = net.createServer((socket) => {
      let buffer = ''
      socket.setEncoding('utf8')
      socket.on('data', (chunk: string) => {
        buffer += chunk
        if (buffer.length > MAX_SOCKET_FRAME_CHARS) {
          socket.end(`${JSON.stringify({ ok: false, error: '协作请求过大。' })}\n`)
          return
        }
        const newline = buffer.indexOf('\n')
        if (newline < 0) return
        const line = buffer.slice(0, newline)
        buffer = ''
        void this.handle(line).then((response) => socket.end(`${JSON.stringify(response)}\n`))
      })
      socket.on('error', () => undefined)
    })
    this.server = server
    server.on('error', this.onError)
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(this.socketPath, () => resolve())
    }).catch(async (error) => {
      this.server = null
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()))
      await unlink(this.socketPath).catch(() => undefined)
      throw error
    })
    try {
      await chmod(this.socketPath, 0o600)
    } catch (error) {
      this.server = null
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()))
      await unlink(this.socketPath).catch(() => undefined)
      throw error
    }
  }

  private async handle(line: string): Promise<{ ok: boolean; data?: unknown; error?: string }> {
    try {
      const request = JSON.parse(line) as CollaborationRequest
      if (!request.originConversationId || !request.sessionToken || !request.command || !Array.isArray(request.args)) throw new Error('协作请求格式不正确。')
      return { ok: true, data: await this.handler(request) }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
    await unlink(this.socketPath).catch(() => undefined)
  }
}

export type CollaborationSessionFile = {
  originConversationId: string
  socketPath: string
  sessionToken: string
}

export async function writeCollaborationSession(userDataPath: string, session: CollaborationSessionFile): Promise<string> {
  const directory = path.join(userDataPath, 'collaboration-sessions')
  const identity = createHash('sha256').update(session.originConversationId).digest('hex')
  const file = path.join(directory, `${identity}.json`)
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await chmod(directory, 0o700)
  await writeFile(file, `${JSON.stringify({ version: 1, ...session })}\n`, { encoding: 'utf8', mode: 0o600 })
  await chmod(file, 0o600)
  return file
}

export async function removeCollaborationSession(file: string): Promise<void> {
  if (!file) return
  await unlink(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
}

const CLI_SOURCE = String.raw`#!/usr/bin/env node
const { readFileSync } = require('node:fs')
const net = require('node:net')
const { randomUUID } = require('node:crypto')

const argv = process.argv.slice(2)
let requestId = randomUUID()
if (argv[0] === '--request-id') {
  argv.shift()
  requestId = argv.shift()
  if (!requestId) {
    console.error('请提供协作请求 ID。')
    process.exit(1)
  }
}
const [command, ...args] = argv
if (!command) {
  console.error('请提供协作命令，例如 list 或 read <conversationId>。')
  process.exit(1)
}
const sessionFile = process.env.ASTRA_DESKTOP_COLLABORATION_SESSION
let session = {}
if (sessionFile) {
  try {
    const parsed = JSON.parse(readFileSync(sessionFile, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid session')
    session = parsed
  } catch {
    console.error('协作会话凭证不可读或已失效，请重新发送一条消息后再试。')
    process.exit(1)
  }
}
const socketPath = session.socketPath || process.env.ASTRA_DESKTOP_COLLABORATION_SOCKET
const originConversationId = session.originConversationId || process.env.ASTRA_DESKTOP_CONVERSATION_ID
const sessionToken = session.sessionToken || process.env.ASTRA_DESKTOP_COLLABORATION_TOKEN
if (!socketPath) {
  console.error('当前对话缺少协作 Socket，请重新发送一条消息后再试。')
  process.exit(1)
}
if (!originConversationId) {
  console.error('当前对话缺少协作会话 ID，请重新发送一条消息后再试。')
  process.exit(1)
}
if (!sessionToken) {
  console.error('当前对话缺少协作令牌，请重新发送一条消息后再试。')
  process.exit(1)
}
const request = { originConversationId, sessionToken, command, args, requestId }
const socket = net.createConnection(socketPath)
let buffer = ''
socket.setEncoding('utf8')
socket.on('connect', () => socket.write(JSON.stringify(request) + '\n'))
socket.on('data', (chunk) => { buffer += chunk })
socket.setTimeout(10_000, () => {
  console.error('协作服务响应超时。')
  socket.destroy()
  process.exitCode = 1
})
socket.on('error', (error) => {
  console.error(error.message)
  process.exitCode = 1
})
socket.on('close', () => {
  try {
    const response = JSON.parse(buffer)
    if (response.ok) console.log(JSON.stringify(response.data, null, 2))
    else {
      console.error(response.error || '协作请求失败。')
      process.exitCode = 1
    }
  } catch {
    console.error('协作服务返回了无效响应。')
    process.exitCode = 1
  }
})
`

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

export async function ensureCollaborationCli(userDataPath: string, runtimePath = process.execPath): Promise<string> {
  const directory = path.join(userDataPath, 'bin')
  const scriptFile = path.join(directory, 'conversation-collaboration.cjs')
  const launcherFile = path.join(directory, 'conversation-collaboration')
  const launcher = [
    '#!/bin/sh',
    'set -eu',
    'export ELECTRON_RUN_AS_NODE=1',
    `exec ${shellQuote(runtimePath)} ${shellQuote(scriptFile)} "$@"`,
    '',
  ].join('\n')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  await writeFile(scriptFile, CLI_SOURCE, { encoding: 'utf8', mode: 0o700 })
  await writeFile(launcherFile, launcher, { encoding: 'utf8', mode: 0o700 })
  await chmod(scriptFile, 0o700)
  await chmod(launcherFile, 0o700)
  return launcherFile
}
