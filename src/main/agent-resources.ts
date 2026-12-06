import { createHash } from 'node:crypto'
import { access, cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { AgentImportSource, CodexImportItem, CodexImportOptions, CodexResourceActivation, CodexResourceKey } from '@shared/types'
import { activateImportedResources } from './imported-resources'

export type AgentResourceItem = CodexImportItem & {
  sourcePath?: string
  config?: unknown
  definition?: Record<string, unknown>
  memory?: string
  threadId?: string
  workspacePath?: string
  enabled?: boolean
}

export type AgentResourceInventory = Record<CodexResourceKey, AgentResourceItem[]>

const labels: Record<AgentImportSource, string> = { workbuddy: 'WorkBuddy', pi: 'Pi', qoder: 'Qoder' }

export function emptyAgentResources(): AgentResourceInventory {
  return { automations: [], memories: [], skills: [], mcpServers: [], plugins: [] }
}

export async function readWorkBuddyResources(root: string, database: DatabaseSync): Promise<AgentResourceInventory> {
  const [settings, installed, skills, memories] = await Promise.all([
    readJson(path.join(root, 'settings.json')),
    readJson(path.join(root, 'plugins', 'installed_plugins.json')),
    readSkillItems([path.join(root, 'skills'), path.join(root, 'connectors', 'skills')]),
    readMemoryFiles(path.join(root, 'memory')),
  ])
  const enabledPlugins = asRecord(asRecord(settings)?.enabledPlugins) || {}
  const pluginRows = asRecord(asRecord(installed)?.plugins) || {}
  const plugins = Object.keys(pluginRows).map((id) => ({
    id,
    label: id,
    detail: 'WorkBuddy 插件定义，按兼容性保留记录',
    enabled: enabledPlugins[id] !== false,
  }))
  const automationRows = safeQuery(database, `
    SELECT id, name, prompt, status, rrule, schedule_type, scheduled_at, next_run_at, cwds
    FROM automations WHERE deleted_at IS NULL ORDER BY updated_at DESC
  `)
  return {
    skills,
    memories,
    mcpServers: mcpItemsFromSettings(settings),
    plugins,
    automations: automationRows.flatMap((row) => {
      const id = stringValue(row.id)
      if (!id) return []
      return [{
        id,
        label: stringValue(row.name) || id,
        detail: stringValue(row.rrule) || stringValue(row.schedule_type) || '未设置计划',
        definition: {
          id,
          name: stringValue(row.name) || id,
          prompt: stringValue(row.prompt) || '',
          status: stringValue(row.status) || '未知',
          rrule: stringValue(row.rrule) || stringValue(row.schedule_type) || '未设置计划',
          scheduled_at: row.scheduled_at,
          next_run_at: row.next_run_at,
          cwds: row.cwds,
        },
      }]
    }),
  }
}

export async function readPiResources(root: string): Promise<AgentResourceInventory> {
  const settings = await readJson(path.join(root, 'settings.json'))
  const globalSkills = process.env.ASTRA_PI_GLOBAL_SKILLS_HOME || path.join(os.homedir(), '.agents', 'skills')
  const skills = await readSkillItems([path.join(root, 'skills'), globalSkills])
  const packages = Array.isArray(asRecord(settings)?.packages) ? asRecord(settings)?.packages as unknown[] : []
  const plugins = packages.flatMap((entry, index) => {
    const record = asRecord(entry)
    const id = typeof entry === 'string' ? entry : stringValue(record?.source) || `package-${index + 1}`
    return [{ id, label: id, detail: 'Pi package，保留来源记录', enabled: true }]
  })
  return { skills, memories: [], mcpServers: mcpItemsFromSettings(settings), plugins, automations: [] }
}

export async function readQoderResources(root: string, database: DatabaseSync): Promise<AgentResourceInventory> {
  const configuredSkills = process.env.ASTRA_QODER_SKILLS_HOME || path.join(os.homedir(), '.qoder', 'skills')
  const skills = await readSkillItems([path.join(root, 'skills'), configuredSkills])
  const mcpRows = safeQuery(database, `
    SELECT server_id, display_name, runtime_name, non_secret_config_json, enabled
    FROM mcp_connection_profiles WHERE COALESCE(source_present, 1) = 1 ORDER BY display_name
  `)
  const pluginRows = safeQuery(database, `
    SELECT plugin_id, entry_json, configured_enabled FROM plugin_inventory_installations ORDER BY plugin_id
  `)
  const automationRows = safeQuery(database, `
    SELECT task_id, name, prompt, schedule_json, trigger_json, enabled, next_run_at, cwd, workspace_id
    FROM scheduled_tasks WHERE deleted_at IS NULL ORDER BY updated_at DESC
  `)
  const memoryRows = safeQuery(database, `
    SELECT session_id, text, covered_message_id, updated_at FROM chat_session_recaps ORDER BY updated_at DESC
  `)
  return {
    skills,
    mcpServers: mcpRows.flatMap((row) => {
      const id = stringValue(row.server_id)
      if (!id) return []
      const config = sanitizeValue(parseRecord(row.non_secret_config_json))
      return [{ id, label: stringValue(row.display_name) || stringValue(row.runtime_name) || id, detail: 'Qoder MCP（不含凭据）', config }]
    }),
    plugins: pluginRows.flatMap((row) => {
      const id = stringValue(row.plugin_id)
      if (!id) return []
      const entry = parseRecord(row.entry_json)
      return [{ id, label: stringValue(entry?.name) || id, detail: 'Qoder 插件定义，按兼容性保留记录', enabled: row.configured_enabled !== 0 }]
    }),
    automations: automationRows.flatMap((row) => {
      const id = stringValue(row.task_id)
      if (!id) return []
      const schedule = stringValue(row.schedule_json) || stringValue(row.trigger_json) || '未设置计划'
      return [{
        id,
        label: stringValue(row.name) || id,
        detail: schedule,
        definition: {
          id,
          name: stringValue(row.name) || id,
          prompt: stringValue(row.prompt) || '',
          status: row.enabled === 0 ? 'PAUSED' : 'ENABLED',
          rrule: schedule,
          next_run_at: row.next_run_at,
          cwd: row.cwd,
          workspace_id: row.workspace_id,
        },
      }]
    }),
    memories: memoryRows.flatMap((row) => {
      const sessionId = stringValue(row.session_id)
      const memory = stringValue(row.text)
      if (!sessionId || !memory) return []
      const covered = stringValue(row.covered_message_id) || 'latest'
      return [{ id: `recap:${sessionId}:${covered}`, label: `会话记忆 · ${sessionId}`, memory, threadId: sessionId }]
    }),
  }
}

export function publicResourceItems(inventory: AgentResourceInventory): Record<CodexResourceKey, CodexImportItem[]> {
  return Object.fromEntries(Object.entries(inventory).map(([key, items]) => [key, items.map(({ id, label, detail }) => ({ id, label, detail }))])) as Record<CodexResourceKey, CodexImportItem[]>
}

export async function writeAgentResourceSnapshot(
  source: AgentImportSource,
  snapshotRoot: string,
  sourceHome: string,
  inventory: AgentResourceInventory,
  options: CodexImportOptions,
): Promise<{ counts: Record<CodexResourceKey, number>; activation: CodexResourceActivation }> {
  await mkdir(snapshotRoot, { recursive: true })
  const selected = (key: CodexResourceKey) => inventory[key].filter((item) => (
    options.resources?.[key] !== false
    && (!options.selectedResources?.[key] || options.selectedResources[key]?.includes(item.id))
  ))
  const selectedSkills = selected('skills')
  const selectedMcp = selected('mcpServers')
  const selectedPlugins = selected('plugins')
  const selectedAutomations = selected('automations')
  const selectedMemories = selected('memories')
  await mkdir(path.join(snapshotRoot, 'skills'), { recursive: true })
  await mkdir(path.join(snapshotRoot, 'automations'), { recursive: true })
  for (const skill of selectedSkills) {
    if (!skill.sourcePath) continue
    const destination = path.join(snapshotRoot, 'skills', path.basename(skill.sourcePath))
    await rm(destination, { recursive: true, force: true })
    await cp(skill.sourcePath, destination, { recursive: true, verbatimSymlinks: true })
  }
  const existingMcp = asRecord(await readJson(path.join(snapshotRoot, 'mcp-servers.json')))
  const previousServers = asRecord(existingMcp?.servers) || {}
  const servers = { ...previousServers, ...Object.fromEntries(selectedMcp.map((item) => [item.id, item.config])) }
  await writeJson(path.join(snapshotRoot, 'mcp-servers.json'), { servers })
  const existingPlugins = asRecord(await readJson(path.join(snapshotRoot, 'plugin-config.json')))
  const previousPlugins = asRecord(existingPlugins?.plugins) || {}
  const plugins = { ...previousPlugins, ...Object.fromEntries(selectedPlugins.map((item) => [item.id, { enabled: item.enabled !== false }])) }
  await writeJson(path.join(snapshotRoot, 'plugin-config.json'), { plugins })
  for (const automation of selectedAutomations) {
    const id = createHash('sha256').update(automation.id).digest('hex').slice(0, 32)
    await writeJson(path.join(snapshotRoot, 'automations', `${id}.json`), automation.definition || { id: automation.id, name: automation.label })
  }
  await writeJson(path.join(snapshotRoot, 'memories.json'), {
    memories: selectedMemories.map((item) => ({
      id: item.id,
      threadId: item.threadId,
      workspacePath: item.workspacePath,
      memory: item.memory || '',
    })),
  })
  const activation = await activateImportedResources(snapshotRoot, sourceHome, options.resources, options.selectedResources, source, labels[source])
  if (selectedMemories.some((item) => !item.threadId) && options.selectedWorkspaces?.length !== 1) {
    activation.warnings.push('全局记忆将写入第一个所选工作区。')
  }
  return {
    counts: {
      skills: selectedSkills.length,
      mcpServers: selectedMcp.length,
      plugins: selectedPlugins.length,
      automations: selectedAutomations.length,
      memories: selectedMemories.length,
    },
    activation,
  }
}

async function readSkillItems(roots: string[]): Promise<AgentResourceItem[]> {
  const items: AgentResourceItem[] = []
  const seen = new Set<string>()
  for (const root of roots) {
    for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || seen.has(entry.name)) continue
      const sourcePath = path.join(root, entry.name)
      if (!await fileExists(path.join(sourcePath, 'SKILL.md'))) continue
      seen.add(entry.name)
      items.push({ id: entry.name, label: entry.name, detail: root, sourcePath })
    }
  }
  return items
}

async function readMemoryFiles(root: string): Promise<AgentResourceItem[]> {
  const items: AgentResourceItem[] = []
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !entry.name.endsWith('.md') || entry.name.endsWith('.bak')) continue
    const memory = (await readFile(path.join(root, entry.name), 'utf8')).trim()
    if (memory) items.push({ id: entry.name, label: entry.name.replace(/\.md$/i, ''), detail: 'WorkBuddy 全局记忆', memory })
  }
  return items
}

function mcpItemsFromSettings(settings: unknown): AgentResourceItem[] {
  const root = asRecord(settings)
  const mcp = asRecord(root?.mcp)
  const servers = asRecord(root?.mcpServers) || asRecord(mcp?.servers) || {}
  return Object.entries(servers).map(([id, config]) => ({ id, label: id, detail: 'MCP（敏感字段不导入）', config: sanitizeValue(config) }))
}

function sanitizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeValue)
  const record = asRecord(value)
  if (!record) return value
  return Object.fromEntries(Object.entries(record).map(([key, item]) => [
    key,
    /token|secret|password|credential|cookie|authorization|api[-_]?key/i.test(key) ? '<redacted>' : sanitizeValue(item),
  ]))
}

function safeQuery(database: DatabaseSync, sql: string): Array<Record<string, unknown>> {
  try {
    return database.prepare(sql).all() as Array<Record<string, unknown>>
  } catch {
    return []
  }
}

async function readJson(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'))
  } catch {
    return null
  }
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  const temporary = `${filePath}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(temporary, filePath)
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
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
