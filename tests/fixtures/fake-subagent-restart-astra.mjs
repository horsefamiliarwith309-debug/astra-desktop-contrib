#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const statePath = process.env.ASTRA_FAKE_SUBAGENT_STATE
const astraUrl = process.env.ASTRA_FAKE_SUBAGENT_ASTRA_URL
while (args[0] === '--api-url' || args[0] === '--expected-auth-generation') args.splice(0, 2)

if (args.includes('--version')) {
  console.log('astra 0.2.20-subagent-restart-test')
  process.exit(0)
}
if (args.includes('--help')) {
  console.log('Usage: astra [--api-url URL] [--expected-auth-generation GENERATION]')
  process.exit(0)
}
if (!astraUrl) throw new Error('ASTRA_FAKE_SUBAGENT_ASTRA_URL is required.')
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({
    version: 1,
    state: 'signed_in',
    astra_url: astraUrl,
    environment: 'synthetic',
    subject: 'fixture',
    generation: 'generation',
  }))
  process.exit(0)
}
if (args[0] === 'auth' && args[1] === 'credential') {
  writeFileSync(3, JSON.stringify({
    version: 1,
    endpoint: astraUrl,
    environment: 'synthetic',
    subject: 'fixture',
    generation: 'generation',
    access_token: 'fixture-token',
    expires_at: Math.floor(Date.now() / 1000) + 600,
  }))
  process.exit(0)
}
if (args[0] === 'refresh') {
  console.log('Synthetic credential is ready')
  process.exit(0)
}
if (args[0] === 'model' && args[1] === 'list') {
  console.log(JSON.stringify({ items: [{ name: 'test-model', description: 'Subagent restart fixture', context_window: 128000, is_active: true }] }))
  process.exit(0)
}
if (args[0] === 'skill' && args[1] === 'list') {
  console.log(JSON.stringify({ skills: [], total: 0, next_cursor: null }))
  process.exit(0)
}
if (args[0] === 'permissions' && args[1] === 'trace') process.exit(0)
if (args[0] === 'session' && args[1] === 'show') {
  if (!statePath) throw new Error('ASTRA_FAKE_SUBAGENT_STATE is required.')
  console.log(readFileSync(statePath, 'utf8'))
  process.exit(0)
}
throw new Error(`Unexpected fake Astra command: ${args.join(' ')}`)
