import { cp, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { dump, JSON_SCHEMA, load } from 'js-yaml'
import type { CodexImportOptions, CodexResourceActivation, ImportedAutomationInfo, ImportedPluginInfo } from '@shared/types'
import { diagnoseImportedPlugin, pluginMcpConfigurations, pluginSkillSources, readPluginManifests } from './plugin-diagnostics'

type JsonRecord = Record<string, unknown>

interface ManagedSkills {
  version: 1
  targets: Record<string, string>
}

interface ManagedMcpServers {
  version: 1
  names: string[]
}

interface ResourceInventory {
  plugins: ImportedPluginInfo[]
  automations: ImportedAutomationInfo[]
  activation?: CodexResourceActivation
}

const TEXT_FILE_EXTENSIONS = new Set(['.md', '.txt', '.json', '.jsonc', '.toml', '.yaml', '.yml', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.sh', '.zsh', '.xml', '.html', '.css'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

async function readJson(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8')) as unknown
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  const temporary = `${filePath}.tmp-${crypto.randomUUID()}`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await rename(temporary, filePath)
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await lstat(filePath)
    return true
  } catch {
    return false
  }
}

export function astraUserStateRoot(): string {
  return process.env.ASTRA_LOCAL_STATE_ROOT?.trim() || path.join(os.homedir(), '.astra')
}

function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => typeof item === 'string' ? [[key, item]] : []))
}

function containsRedacted(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('<redacted>')
  if (Array.isArray(value)) return value.some(containsRedacted)
  if (isRecord(value)) return Object.values(value).some(containsRedacted)
  return false
}

function convertMcpServer(value: unknown): JsonRecord | null {
  if (!isRecord(value)) return null
  if (typeof value.command === 'string' && value.command.trim()) {
    return {
      command: value.command,
      ...(Array.isArray(value.args) ? { args: value.args.filter((item): item is string => typeof item === 'string') } : {}),
      ...(isRecord(value.env) ? { env: stringRecord(value.env) } : {}),
      ...(value.disabled === true || value.enabled === false ? { disabled: true } : {}),
    }
  }
  if (typeof value.url === 'string' && value.url.trim()) {
    return {
      url: value.url,
      ...(typeof value.type === 'string' ? { type: value.type } : {}),
      ...(isRecord(value.headers) ? { headers: stringRecord(value.headers) } : {}),
      ...(typeof value.auth_token === 'string' ? { auth_token: value.auth_token } : {}),
      ...(value.disabled === true || value.enabled === false ? { disabled: true } : {}),
    }
  }
  return null
}

async function rewriteSkillPaths(root: string, replacements: Array<[string, string]>): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const filePath = path.join(root, entry.name)
    if (entry.isDirectory()) {
      await rewriteSkillPaths(filePath, replacements)
      continue
    }
    if (!entry.isFile() || !TEXT_FILE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue
    let text: string
    try {
      text = await readFile(filePath, 'utf8')
    } catch {
      continue
    }
    if (text.includes('\u0000')) continue
    let next = text
    if (entry.name === 'SKILL.md') next = normalizeSkillCompatibility(next)
    for (const [from, to] of replacements) {
      if (from && from !== to) next = next.split(from).join(to)
    }
    if (next !== text) await writeFile(filePath, next, 'utf8')
  }
}

function normalizeSkillCompatibility(text: string): string {
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (!header) return text
  let fields: unknown
  try {
    fields = load(header[1], { schema: JSON_SCHEMA })
  } catch {
    return text
  }
  if (!isRecord(fields) || typeof fields.compatibility !== 'string') return text
  // Codex permits compatibility prose. Astra reserves the field for structured requirements.
  const { compatibility, ...manifest } = fields
  const notes = compatibility.trim() ? `\n## Compatibility\n\n${compatibility.trim()}\n` : ''
  return `---\n${dump(manifest, { schema: JSON_SCHEMA, lineWidth: -1 })}---\n${text.slice(header[0].length)}${notes}`
}

async function activateSkills(
  snapshotRoot: string, codexHome: string, stateRoot: string, namespace: string, include?: (name: string, plugin: string) => boolean,
): Promise<CodexResourceActivation['skills']> {
  const sourceRoot = path.join(snapshotRoot, 'skills')
  const targetRoot = path.join(stateRoot, 'skills')
  const sources = [
    ...(await readdir(sourceRoot, { withFileTypes: true }).catch(() => []))
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({ plugin: '', name: entry.name, path: path.join(sourceRoot, entry.name) })),
    ...(await Promise.all((await readPluginManifests(snapshotRoot)).map(async (manifest) => pluginSkillSources(manifest)))).flat(),
  ]
  const manifestPath = path.join(stateRoot, `${namespace}-imported-skills.json`)
  const stored = await readJson(manifestPath)
  const managed: ManagedSkills = isRecord(stored) && stored.version === 1 && isRecord(stored.targets)
    ? { version: 1, targets: Object.fromEntries(Object.entries(stored.targets).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) }
    : { version: 1, targets: {} }
  const selectedSources = include ? sources.filter((source) => include(source.name, source.plugin)) : sources
  const sourceNames = new Set(sources.map((source) => source.name))
  const conflicts: string[] = []
  let activated = 0
  const seen = new Set<string>()
  for (const source of selectedSources) {
    if (!await exists(path.join(source.path, 'SKILL.md'))) continue
    if (seen.has(source.name)) {
      conflicts.push(`${source.plugin}:${source.name}`)
      continue
    }
    seen.add(source.name)
    const target = path.join(targetRoot, source.name)
    if (await exists(target) && !managed.targets[source.name]) {
      conflicts.push(source.plugin ? `${source.plugin}:${source.name}` : source.name)
      continue
    }
    await rm(target, { recursive: true, force: true })
    await cp(source.path, target, { recursive: true })
    await rewriteSkillPaths(target, [
      [codexHome, snapshotRoot],
      ['~/.codex', snapshotRoot],
      ['$CODEX_HOME', snapshotRoot],
      ['${CODEX_HOME}', snapshotRoot],
    ])
    managed.targets[source.name] = source.path
    activated += 1
  }
  for (const targetName of Object.keys(managed.targets)) {
    if (include || sourceNames.has(targetName)) continue
    await rm(path.join(targetRoot, targetName), { recursive: true, force: true })
    delete managed.targets[targetName]
  }
  await writeJson(manifestPath, managed)
  return { total: selectedSources.length, activated, conflicts }
}

async function activateMcpServers(
  snapshotRoot: string, stateRoot: string, namespace: string, include?: (name: string, plugin: string) => boolean,
): Promise<CodexResourceActivation['mcpServers']> {
  const snapshot = await readJson(path.join(snapshotRoot, 'mcp-servers.json'))
  const servers = isRecord(snapshot) && isRecord(snapshot.servers) ? snapshot.servers : {}
  const configPath = path.join(stateRoot, 'mcp.json')
  const manifestPath = path.join(stateRoot, `${namespace}-imported-mcp.json`)
  const storedConfig = await readJson(configPath)
  const config: JsonRecord = isRecord(storedConfig) ? storedConfig : {}
  const currentServers = isRecord(config.mcpServers) ? config.mcpServers : {}
  const storedManaged = await readJson(manifestPath)
  const managedNames = new Set(isRecord(storedManaged) && Array.isArray(storedManaged.names)
    ? storedManaged.names.filter((name): name is string => typeof name === 'string')
    : [])
  const pending: string[] = []
  const conflicts: string[] = []
  let activated = 0
  const entries = [
    ...Object.entries(servers).map(([name, raw]) => ({ plugin: '', name, raw })),
    ...(await Promise.all((await readPluginManifests(snapshotRoot)).map(async (manifest) => pluginMcpConfigurations(manifest)))).flat()
      .map((server) => ({ plugin: server.plugin, name: server.name, raw: server.config })),
  ]
  const seen = new Set<string>()
  const selectedEntries = include ? entries.filter(({ name, plugin }) => include(name, plugin)) : entries
  for (const { plugin, name, raw } of selectedEntries) {
    const displayName = plugin ? `${plugin}:${name}` : name
    if (seen.has(name)) {
      conflicts.push(displayName)
      continue
    }
    seen.add(name)
    const converted = convertMcpServer(raw)
    const codexRuntimeCommand = isRecord(raw) && typeof raw.command === 'string' && /ChatGPT\.app|Codex\.app|\.codex[\\/]/i.test(raw.command)
    const needsConfiguration = !converted || containsRedacted(raw) || codexRuntimeCommand
    if (await exists(configPath) && Object.hasOwn(currentServers, name) && !managedNames.has(name)) {
      conflicts.push(displayName)
      continue
    }
    if (!converted) {
      pending.push(displayName)
      continue
    }
    if (needsConfiguration) converted.disabled = true
    currentServers[name] = converted
    managedNames.add(name)
    if (needsConfiguration) pending.push(displayName)
    else if (converted.disabled !== true) activated += 1
  }
  config.mcpServers = currentServers
  await writeJson(configPath, config)
  await writeJson(manifestPath, { version: 1, names: [...managedNames].sort() } satisfies ManagedMcpServers)
  return { total: selectedEntries.length, activated, pending, conflicts }
}

export async function activateImportedResources(
  snapshotRoot: string,
  codexHome: string,
  selection: CodexImportOptions['resources'] = {},
  selectedItems?: CodexImportOptions['selectedResources'],
  namespace = 'codex',
  sourceLabel = 'Codex',
): Promise<CodexResourceActivation> {
  const stateRoot = astraUserStateRoot()
  const emptySkills: CodexResourceActivation['skills'] = { total: 0, activated: 0, conflicts: [] }
  const emptyMcp: CodexResourceActivation['mcpServers'] = { total: 0, activated: 0, pending: [], conflicts: [] }
  const inventory = await readImportedResourceInventory(snapshotRoot)
  const disabledPlugins = new Set(inventory.plugins.filter(({ enabled }) => !enabled).map(({ id }) => id.split('@')[0]))
  const selectedPlugins = selectedItems?.plugins?.map((id) => id.split('@')[0])
  const includePlugin = (name: string) => selection.plugins !== false && !disabledPlugins.has(name)
    && (!selectedPlugins || selectedPlugins.includes(name))
  const skillFilter = selectedItems || disabledPlugins.size > 0 || selection.plugins === false || selection.skills === false
    ? (name: string, plugin: string) => plugin ? includePlugin(plugin)
      : selection.skills !== false && (!selectedItems?.skills || selectedItems.skills.includes(name))
    : undefined
  const mcpFilter = selectedItems || disabledPlugins.size > 0 || selection.plugins === false || selection.mcpServers === false
    ? (name: string, plugin: string) => plugin ? includePlugin(plugin)
      : selection.mcpServers !== false && (!selectedItems?.mcpServers || selectedItems.mcpServers.includes(name))
    : undefined
  const [skills, mcpServers] = await Promise.all([
    selection.skills === false && selection.plugins === false ? Promise.resolve(emptySkills) : activateSkills(snapshotRoot, codexHome, stateRoot, namespace, skillFilter),
    selection.mcpServers === false && selection.plugins === false ? Promise.resolve(emptyMcp) : activateMcpServers(snapshotRoot, stateRoot, namespace, mcpFilter),
  ])
  if (selection.plugins === false) inventory.plugins = []
  else if (selectedItems?.plugins) inventory.plugins = inventory.plugins.filter((plugin) => selectedItems.plugins?.includes(plugin.id))
  if (selection.automations === false) inventory.automations = []
  else if (selectedItems?.automations) inventory.automations = inventory.automations.filter((item) => selectedItems.automations?.includes(item.id))
  const builtinEquivalent = inventory.plugins.filter((plugin) => plugin.status === 'builtin_equivalent').length
  const ready = inventory.plugins.filter((plugin) => plugin.status === 'ready').length
  const needsSetup = inventory.plugins.filter((plugin) => plugin.status === 'needs_setup').length
  const partial = inventory.plugins.filter((plugin) => plugin.status === 'partial').length
  const warnings = [
    ...skills.conflicts.map((name) => `Skill ${name} 已存在，保留原版本。`),
    ...mcpServers.conflicts.map((name) => `MCP ${name} 已存在，保留原配置。`),
    ...mcpServers.pending.map((name) => `MCP ${name} 需要补充凭据或改用 Astra 可用的启动命令。`),
    ...(inventory.plugins.some((plugin) => plugin.status === 'unsupported') ? [`部分 ${sourceLabel} 内置插件依赖专有运行时，无法迁移。`] : []),
    ...(inventory.automations.length > 0 ? [`${sourceLabel} 定时任务依赖其调度器，Astra Desktop 当前仅保留提示词与计划。`] : []),
  ]
  const activation: CodexResourceActivation = {
    skills,
    mcpServers,
    plugins: {
      total: inventory.plugins.length,
      builtinEquivalent,
      unsupported: inventory.plugins.filter((plugin) => plugin.status === 'unsupported').length,
      ...(ready ? { ready } : {}),
      ...(needsSetup ? { needsSetup } : {}),
      ...(partial ? { partial } : {}),
    },
    automations: { total: inventory.automations.length, schedulable: 0 },
    warnings,
  }
  await writeJson(path.join(snapshotRoot, 'resources.json'), activation)
  return activation
}

export async function ensureImportedResourcesActivated(snapshotRoot: string, codexHome: string): Promise<void> {
  if (!await exists(path.join(snapshotRoot, 'skills'))) return
  if (await exists(path.join(snapshotRoot, 'resources.json'))) return
  await activateImportedResources(snapshotRoot, codexHome)
}

export async function resetImportedCodexResources(namespace = 'codex'): Promise<void> {
  const stateRoot = astraUserStateRoot()
  const skillsManifest = await readJson(path.join(stateRoot, `${namespace}-imported-skills.json`))
  const skillTargets = isRecord(skillsManifest) && isRecord(skillsManifest.targets) ? Object.keys(skillsManifest.targets) : []
  await Promise.all(skillTargets.map((name) => rm(path.join(stateRoot, 'skills', name), { recursive: true, force: true })))

  const mcpManifest = await readJson(path.join(stateRoot, `${namespace}-imported-mcp.json`))
  const managedNames = new Set(isRecord(mcpManifest) && Array.isArray(mcpManifest.names)
    ? mcpManifest.names.filter((name): name is string => typeof name === 'string')
    : [])
  if (managedNames.size > 0) {
    const configPath = path.join(stateRoot, 'mcp.json')
    const storedConfig = await readJson(configPath)
    if (isRecord(storedConfig)) {
      const currentServers = isRecord(storedConfig.mcpServers) ? { ...storedConfig.mcpServers } : {}
      for (const name of managedNames) delete currentServers[name]
      storedConfig.mcpServers = currentServers
      await writeJson(configPath, storedConfig)
    }
  }
  await Promise.all([
    rm(path.join(stateRoot, `${namespace}-imported-skills.json`), { force: true }),
    rm(path.join(stateRoot, `${namespace}-imported-mcp.json`), { force: true }),
  ])
}

export async function resetImportedAgentResources(source: string): Promise<void> {
  await resetImportedCodexResources(source)
}

export async function importCodexWorkspaceSkills(sourcePath: string, destinationPath: string, snapshotRoot: string): Promise<void> {
  const markerPath = path.join(destinationPath, '.astra', 'codex-skills-import.json')
  if (await exists(markerPath)) return
  const codexHome = path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'))
  let imported = 0
  const conflicts: string[] = []
  for (const relativeRoot of ['.agents/skills', '.codex/skills']) {
    const sourceRoot = path.join(sourcePath, relativeRoot)
    for (const entry of await readdir(sourceRoot, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || !await exists(path.join(sourceRoot, entry.name, 'SKILL.md'))) continue
      const target = path.join(destinationPath, '.astra', 'skills', entry.name)
      if (await exists(target)) {
        conflicts.push(entry.name)
        continue
      }
      await mkdir(path.dirname(target), { recursive: true })
      await cp(path.join(sourceRoot, entry.name), target, { recursive: true })
      await rewriteSkillPaths(target, [
        [codexHome, snapshotRoot],
        ['~/.codex', snapshotRoot],
        ['$CODEX_HOME', snapshotRoot],
        ['${CODEX_HOME}', snapshotRoot],
      ])
      imported += 1
    }
  }
  if (imported === 0 && conflicts.length === 0) return
  await writeJson(markerPath, { version: 1, importedAt: new Date().toISOString(), imported, conflicts })
}

export async function readImportedResourceInventory(snapshotRoot: string): Promise<ResourceInventory> {
  const [pluginSnapshot, automationEntries, activation, manifests] = await Promise.all([
    readJson(path.join(snapshotRoot, 'plugin-config.json')),
    readdir(path.join(snapshotRoot, 'automations'), { withFileTypes: true }).catch(() => []),
    readJson(path.join(snapshotRoot, 'resources.json')),
    readPluginManifests(snapshotRoot),
  ])
  const pluginConfig = isRecord(pluginSnapshot) && isRecord(pluginSnapshot.plugins) ? pluginSnapshot.plugins : {}
  const plugins = await Promise.all(Object.entries(pluginConfig).map(async ([id, value]) => ({
    enabled: !isRecord(value) || value.enabled !== false,
    ...await diagnoseImportedPlugin(id, manifests),
  })))
  const automations: ImportedAutomationInfo[] = []
  for (const entry of automationEntries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const automation = await readJson(path.join(snapshotRoot, 'automations', entry.name))
    if (!isRecord(automation)) continue
    const id = typeof automation.id === 'string' ? automation.id : entry.name.replace(/\.json$/i, '')
    const name = typeof automation.name === 'string' ? automation.name : id
    automations.push({
      id,
      name,
      schedule: typeof automation.rrule === 'string' ? automation.rrule : '未设置计划',
      sourceStatus: typeof automation.status === 'string' ? automation.status : '未知',
      detail: '提示词与计划已保留；Astra CLI 当前没有定时调度器，不会自动执行。',
    })
  }
  return {
    plugins,
    automations,
    ...(isRecord(activation) ? { activation: activation as unknown as CodexResourceActivation } : {}),
  }
}
