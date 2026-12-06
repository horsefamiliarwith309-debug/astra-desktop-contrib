import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AgentImportSource, CodexImportOptions, Conversation, Workspace } from '@shared/types'

const runtime = vi.hoisted(() => ({ appRoot: '' }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.appRoot } }))

import { agentImportRoot, detectAgentImport, importAgentSnapshot, resetAgentImportFiles } from '../src/main/agent-import'
import { resetImportedAgentResources } from '../src/main/imported-resources'

let fixtureRoot = ''
let stateRoot = ''

beforeEach(async () => {
  fixtureRoot = await mkdtemp(path.join(os.tmpdir(), 'astra-agent-resources-'))
  runtime.appRoot = path.join(fixtureRoot, 'app')
  stateRoot = path.join(fixtureRoot, 'state')
  vi.stubEnv('ASTRA_LOCAL_STATE_ROOT', stateRoot)
  vi.stubEnv('ASTRA_WORKBUDDY_HOME', path.join(fixtureRoot, 'workbuddy'))
  vi.stubEnv('ASTRA_PI_HOME', path.join(fixtureRoot, 'pi-agent'))
  vi.stubEnv('ASTRA_QODER_HOME', path.join(fixtureRoot, 'qoder'))
  vi.stubEnv('ASTRA_PI_GLOBAL_SKILLS_HOME', path.join(fixtureRoot, 'pi-global-skills'))
  vi.stubEnv('ASTRA_QODER_SKILLS_HOME', path.join(fixtureRoot, 'qoder-global-skills'))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(fixtureRoot, { recursive: true, force: true })
})

async function writeSkill(root: string, name: string): Promise<void> {
  await mkdir(path.join(root, name), { recursive: true })
  await writeFile(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\ndescription: fixture\n---\n${name} body\n`, 'utf8')
}

async function readJson(filePath: string): Promise<any> {
  return JSON.parse(await readFile(filePath, 'utf8'))
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await readFile(filePath)
    return true
  } catch {
    return false
  }
}

async function importResources(source: AgentImportSource, selectedResources: CodexImportOptions['selectedResources']) {
  const data: { workspaces: Workspace[]; conversations: Conversation[] } = { workspaces: [], conversations: [] }
  const result = await importAgentSnapshot(source, data, async () => {}, {
    includeWorkspaces: false,
    includeConversations: false,
    selectedWorkspaces: [],
    selectedConversationIds: [],
    resources: { skills: true, mcpServers: true, plugins: true, memories: true, automations: true },
    selectedResources,
  })
  return { data, result }
}

describe('Agent resource imports', () => {
  it('imports selected WorkBuddy resources and keeps secrets disabled', async () => {
    const root = path.join(fixtureRoot, 'workbuddy')
    await mkdir(root, { recursive: true })
    const database = new DatabaseSync(path.join(root, 'workbuddy.db'))
    database.exec(`
      CREATE TABLE sessions (id TEXT, cwd TEXT, title TEXT, custom_title TEXT, model TEXT, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER, is_playground INTEGER);
      CREATE TABLE workspaces (path TEXT);
      CREATE TABLE automations (id TEXT, name TEXT, prompt TEXT, status TEXT, rrule TEXT, schedule_type TEXT, scheduled_at INTEGER, next_run_at INTEGER, cwds TEXT, deleted_at INTEGER, updated_at INTEGER);
      INSERT INTO automations VALUES ('wb-auto', 'WB automation', 'run wb', 'ENABLED', 'FREQ=DAILY', NULL, NULL, NULL, '[]', NULL, 0);
    `)
    database.close()
    await writeSkill(path.join(root, 'skills'), 'wb-skill')
    await writeSkill(path.join(root, 'skills'), 'other-skill')
    await mkdir(path.join(root, 'memory'), { recursive: true })
    await writeFile(path.join(root, 'memory', 'global.md'), 'WB memory', 'utf8')
    await mkdir(path.join(root, 'plugins'), { recursive: true })
    const settings = {
      mcpServers: { 'wb-mcp': { command: '/bin/echo', args: ['wb'], env: { API_KEY: 'secret' } } },
      enabledPlugins: { 'wb-plugin': true },
    }
    await writeFile(path.join(root, 'settings.json'), JSON.stringify(settings), 'utf8')
    await writeFile(path.join(root, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'wb-plugin': [{}] } }), 'utf8')

    const detection = await detectAgentImport('workbuddy')
    expect(detection).toMatchObject({ skills: 2, mcpServers: 1, plugins: 1, automations: 1, memories: 1 })
    const { result } = await importResources('workbuddy', {
      skills: ['wb-skill'], mcpServers: ['wb-mcp'], plugins: ['wb-plugin'], automations: ['wb-auto'], memories: ['global.md'],
    })
    expect(result).toMatchObject({ skills: 1, mcpServers: 1, plugins: 1, automations: 1, memories: 1, failed: 0 })
    expect(result.resources?.skills.activated).toBe(1)
    expect(result.resources?.mcpServers.pending).toEqual(['wb-mcp'])
    expect(await readFile(path.join(stateRoot, 'skills', 'wb-skill', 'SKILL.md'), 'utf8')).toContain('wb-skill body')
    expect(await exists(path.join(agentImportRoot('workbuddy'), 'skills', 'other-skill', 'SKILL.md'))).toBe(false)
    const mcp = await readJson(path.join(stateRoot, 'mcp.json'))
    expect(mcp.mcpServers['wb-mcp'].env.API_KEY).toBe('<redacted>')
    expect(JSON.stringify(mcp)).not.toContain('secret')
    const memories = await readJson(path.join(agentImportRoot('workbuddy'), 'memories.json'))
    expect(memories.memories[0].memory).toBe('WB memory')
    expect(await readFile(path.join(root, 'skills', 'wb-skill', 'SKILL.md'), 'utf8')).toContain('wb-skill body')

    await resetImportedAgentResources('workbuddy')
    await resetAgentImportFiles('workbuddy')
    expect(await exists(path.join(stateRoot, 'skills', 'wb-skill', 'SKILL.md'))).toBe(false)
    expect(await exists(path.join(agentImportRoot('workbuddy'), 'memories.json'))).toBe(false)
  })

  it('imports selected Pi skills, MCP and package records', async () => {
    const root = path.join(fixtureRoot, 'pi-agent')
    await mkdir(path.join(root, 'sessions'), { recursive: true })
    await writeSkill(path.join(root, 'skills'), 'pi-skill')
    await writeFile(path.join(root, 'settings.json'), JSON.stringify({
      mcpServers: { 'pi-mcp': { command: '/bin/echo', args: ['pi'] } },
      packages: ['npm:@example/pi-tools'],
    }), 'utf8')

    const detection = await detectAgentImport('pi')
    expect(detection).toMatchObject({ skills: 1, mcpServers: 1, plugins: 1, automations: 0, memories: 0 })
    const { result } = await importResources('pi', {
      skills: ['pi-skill'], mcpServers: ['pi-mcp'], plugins: ['npm:@example/pi-tools'], automations: [], memories: [],
    })
    expect(result).toMatchObject({ skills: 1, mcpServers: 1, plugins: 1, automations: 0, memories: 0, failed: 0 })
    expect(result.resources?.mcpServers.activated).toBe(1)
    expect(await readFile(path.join(stateRoot, 'skills', 'pi-skill', 'SKILL.md'), 'utf8')).toContain('pi-skill body')
    const mcp = await readJson(path.join(stateRoot, 'mcp.json'))
    expect(mcp.mcpServers['pi-mcp'].command).toBe('/bin/echo')
    const plugins = await readJson(path.join(agentImportRoot('pi'), 'plugin-config.json'))
    expect(plugins.plugins['npm:@example/pi-tools'].enabled).toBe(true)

    await resetImportedAgentResources('pi')
    expect(await exists(path.join(stateRoot, 'skills', 'pi-skill', 'SKILL.md'))).toBe(false)
    expect(mcp.mcpServers['pi-mcp']).toBeDefined()
  })

  it('imports selected Qoder resources from non-secret database fields and preserves automations and recaps', async () => {
    const root = path.join(fixtureRoot, 'qoder')
    await mkdir(root, { recursive: true })
    const database = new DatabaseSync(path.join(root, 'main.sqlite'))
    database.exec(`
      CREATE TABLE workspaces (workspace_id TEXT, name TEXT, root_paths_json TEXT, deleted_at TEXT, archived INTEGER);
      CREATE TABLE chat_sessions (session_id TEXT, title TEXT, cwd TEXT, workspace_id TEXT, model TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT, archived INTEGER);
      CREATE TABLE chat_session_messages (session_id TEXT, message_id TEXT, role TEXT, payload_json TEXT, created_at TEXT, sequence INTEGER);
      CREATE TABLE mcp_connection_profiles (server_id TEXT, display_name TEXT, runtime_name TEXT, non_secret_config_json TEXT, enabled INTEGER, source_present INTEGER);
      CREATE TABLE plugin_inventory_installations (plugin_id TEXT, entry_json TEXT, configured_enabled INTEGER);
      CREATE TABLE scheduled_tasks (task_id TEXT, name TEXT, prompt TEXT, schedule_json TEXT, trigger_json TEXT, enabled INTEGER, next_run_at INTEGER, cwd TEXT, workspace_id TEXT, deleted_at TEXT, updated_at TEXT);
      CREATE TABLE chat_session_recaps (session_id TEXT, text TEXT, covered_message_id TEXT, updated_at TEXT);
      INSERT INTO mcp_connection_profiles VALUES ('qoder-mcp', 'Qoder MCP', 'qoder-mcp', '{"command":"/bin/echo","args":["qoder"]}', 1, 1);
      INSERT INTO plugin_inventory_installations VALUES ('qoder-plugin', '{"name":"Qoder plugin"}', 1);
      INSERT INTO scheduled_tasks VALUES ('qoder-auto', 'Qoder automation', 'run qoder', '{"frequency":"daily"}', NULL, 1, NULL, '/work/qoder', 'workspace-one', NULL, '0');
      INSERT INTO chat_session_recaps VALUES ('qoder-session', 'Qoder memory', 'latest', '0');
    `)
    database.close()
    await writeSkill(path.join(root, 'skills'), 'qoder-skill')

    const detection = await detectAgentImport('qoder')
    expect(detection).toMatchObject({ skills: 1, mcpServers: 1, plugins: 1, automations: 1, memories: 1 })
    const { result } = await importResources('qoder', {
      skills: ['qoder-skill'], mcpServers: ['qoder-mcp'], plugins: ['qoder-plugin'], automations: ['qoder-auto'], memories: ['recap:qoder-session:latest'],
    })
    expect(result).toMatchObject({ skills: 1, mcpServers: 1, plugins: 1, automations: 1, memories: 1, failed: 0 })
    expect(result.resources?.mcpServers.activated).toBe(1)
    expect(await readFile(path.join(stateRoot, 'skills', 'qoder-skill', 'SKILL.md'), 'utf8')).toContain('qoder-skill body')
    const memories = await readJson(path.join(agentImportRoot('qoder'), 'memories.json'))
    expect(memories.memories[0]).toMatchObject({ threadId: 'qoder-session', memory: 'Qoder memory' })
    const mcp = await readJson(path.join(stateRoot, 'mcp.json'))
    expect(mcp.mcpServers['qoder-mcp'].command).toBe('/bin/echo')

    await resetImportedAgentResources('qoder')
    expect(await exists(path.join(stateRoot, 'skills', 'qoder-skill', 'SKILL.md'))).toBe(false)
    const resetMcp = await readJson(path.join(stateRoot, 'mcp.json'))
    expect(resetMcp.mcpServers['qoder-mcp']).toBeUndefined()
  })
})
