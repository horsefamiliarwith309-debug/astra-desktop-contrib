import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { DelegatedAgent, DelegatedAgentCatalog, DelegatedAgentScope } from '@shared/types'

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
    if (typeof value.id !== 'string' || !/^[a-z][a-z\d-]{0,39}$/.test(value.id) || ids.has(value.id)
      || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80
      || typeof value.prompt !== 'string' || !value.prompt.trim() || value.prompt.length > 12_000
      || typeof value.enabled !== 'boolean' || typeof value.allowDelegation !== 'boolean'
      || (value.mode !== 'worktree' && value.mode !== 'read-only')
      || typeof value.maxMinutes !== 'number' || !Number.isInteger(value.maxMinutes) || value.maxMinutes < 1 || value.maxMinutes > 60
      || (value.model !== undefined && (typeof value.model !== 'string' || !value.model.trim() || value.model.length > 150))
      || (value.reasoningEffort !== undefined && (typeof value.reasoningEffort !== 'string' || !value.model
        || !/^[a-z0-9_-]{1,30}$/i.test(value.reasoningEffort)))) throw new Error('Agent 定义格式无效或 ID 重复。')
    ids.add(value.id)
    const { id, name, prompt, enabled, allowDelegation, mode, maxMinutes, model, reasoningEffort } = value
    return { id, name, prompt, enabled, allowDelegation, mode, maxMinutes, model, reasoningEffort }
  })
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
