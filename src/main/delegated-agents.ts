import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { DelegatedAgent, DelegatedAgentCatalog, DelegatedAgentScope, ResolvedDelegatedAgent } from '@shared/types'

const delegatedAgentFields = new Set(['id', 'name', 'prompt', 'enabled', 'allowDelegation', 'mode', 'maxMinutes', 'maxSteps', 'allowedTools', 'remoteAccess', 'model', 'reasoningEffort'])
export const delegatedAgentRemoteTools = ['web_fetch', 'web_search'] as const
const remoteToolNames = new Set<string>(delegatedAgentRemoteTools)

function parseAllowedTools(input: unknown): string[] | undefined {
  if (input === undefined) return undefined
  if (!Array.isArray(input) || input.length > 64 || input.some((tool) => (
    typeof tool !== 'string' || !/^[a-z][a-z\d_-]{0,119}$/i.test(tool)
  ))) throw new Error('Agent 工具白名单必须是最多 64 个有效 CLI 工具名。')
  const tools = input as string[]
  if (new Set(tools.map((tool) => tool.toLowerCase())).size !== tools.length) throw new Error('Agent 工具白名单不能包含重复项。')
  return [...tools]
}

export function parseDelegatedAgents(input: string): DelegatedAgent[] {
  if (Buffer.byteLength(input, 'utf8') > 96_000) throw new Error('Agent 定义超过 96 KB。')
  const document = JSON.parse(input) as { version?: number; agents?: unknown } | null
  if (document?.version !== 1 || !Array.isArray(document.agents) || document.agents.length > 40) {
    throw new Error('Agent 定义需要 version: 1 和 agents 数组，最多 40 项。')
  }
  const ids = new Set<string>()
  return document.agents.map((agent) => {
    if (!agent || typeof agent !== 'object') throw new Error('Agent 定义必须是对象。')
    const value = agent as Record<string, unknown>
    const unsupported = Object.keys(value).filter((key) => !delegatedAgentFields.has(key))
    if (unsupported.length) throw new Error(`Agent 定义包含当前运行时不支持的字段：${unsupported.join(', ')}。`)
    const allowedTools = parseAllowedTools(value.allowedTools)
    const remoteAccess = value.remoteAccess
    if (remoteAccess !== undefined && remoteAccess !== 'allow' && remoteAccess !== 'deny') throw new Error('Agent 远端访问策略无效。')
    if (remoteAccess === 'deny' && allowedTools?.some((tool) => remoteToolNames.has(tool.toLowerCase()))) {
      throw new Error('禁止远端工具时，工具白名单不能包含 web_fetch 或 web_search。')
    }
    if (typeof value.id !== 'string' || !/^[a-z][a-z\d-]{0,39}$/.test(value.id) || ids.has(value.id)
      || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80
      || typeof value.prompt !== 'string' || !value.prompt.trim() || value.prompt.length > 12_000
      || typeof value.enabled !== 'boolean' || typeof value.allowDelegation !== 'boolean'
      || (value.mode !== 'worktree' && value.mode !== 'read-only')
      || typeof value.maxMinutes !== 'number' || !Number.isInteger(value.maxMinutes) || value.maxMinutes < 1 || value.maxMinutes > 60
      || (value.maxSteps !== undefined && (typeof value.maxSteps !== 'number' || !Number.isInteger(value.maxSteps) || value.maxSteps < 1 || value.maxSteps > 1000))
      || (value.model !== undefined && (typeof value.model !== 'string' || !value.model.trim() || value.model.length > 150))
      || (value.reasoningEffort !== undefined && (typeof value.reasoningEffort !== 'string' || !value.model
        || !/^[a-z0-9_-]{1,30}$/i.test(value.reasoningEffort)))) throw new Error('Agent 定义格式无效或 ID 重复。')
    ids.add(value.id)
    const { id, name, prompt, enabled, allowDelegation, mode, maxMinutes, maxSteps, model, reasoningEffort } = value
    return { id, name, prompt, enabled, allowDelegation, mode, maxMinutes, maxSteps, allowedTools, remoteAccess, model, reasoningEffort }
  })
}

export function delegatedAgentEnvironment(agent: ResolvedDelegatedAgent | undefined): Record<string, string> {
  if (!agent) return {}
  return {
    ASTRA_TURN_TIMEOUT_S: String(agent.maxMinutes * 60),
    ...(agent.maxSteps === undefined ? {} : {
      ASTRA_MAX_TURNS: String(agent.maxSteps),
      ASTRA_PLAN_SUBTASK_MAX_TURNS: String(agent.maxSteps),
    }),
  }
}

export function delegatedAgentToolPolicy(agent: ResolvedDelegatedAgent | undefined): {
  allowedTools?: readonly string[]
  disallowedTools?: readonly string[]
} {
  if (!agent) return {}
  return {
    ...(agent.allowedTools === undefined ? {} : { allowedTools: agent.allowedTools }),
    ...(agent.remoteAccess === 'deny' ? { disallowedTools: delegatedAgentRemoteTools } : {}),
  }
}

async function safeAgentFile(userData: string, project: string, scope: DelegatedAgentScope, create = false): Promise<string> {
  const root = await realpath(scope === 'user' ? userData : project)
  const directory = scope === 'project' ? path.join(root, '.astra') : root
  if (create) await mkdir(directory, { recursive: true })
  if (await realpath(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT' || create) throw error
    return directory
  }) !== directory) throw new Error('Agent 目录不能是指向其他位置的链接。')
  const file = path.join(directory, scope === 'user' ? 'delegated-agents.json' : 'agents.json')
  const entry = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (entry && (!entry.isFile() || entry.size > 96_000)) throw new Error('Agent 定义必须是本目录下的普通 JSON 文件，且小于 96 KB。')
  return file
}

export async function readDelegatedAgents(userData: string, project: string): Promise<DelegatedAgentCatalog> {
  async function load(scope: DelegatedAgentScope): Promise<DelegatedAgent[]> {
    const file = await safeAgentFile(userData, project, scope)
    const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return '{"version":1,"agents":[]}'
    })
    return parseDelegatedAgents(text)
  }
  const [user, projectAgents] = await Promise.all([load('user'), load('project')])
  const effective = new Map(user.map((agent) => [agent.id, { ...agent, scope: 'user' as DelegatedAgentScope }]))
  for (const agent of projectAgents) effective.set(agent.id, { ...agent, scope: 'project' })
  return { user, project: projectAgents, effective: [...effective.values()] }
}

export async function saveDelegatedAgents(userData: string, project: string, scope: DelegatedAgentScope, input: string): Promise<void> {
  if (scope !== 'user' && scope !== 'project') throw new Error('Agent 定义范围无效。')
  const agents = parseDelegatedAgents(input)
  const file = await safeAgentFile(userData, project, scope, true)
  const temp = `${file}.${randomUUID()}.tmp`
  await writeFile(temp, JSON.stringify({ version: 1, agents }, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  try {
    await rename(temp, file)
  } finally {
    await unlink(temp).catch(() => undefined)
  }
}
