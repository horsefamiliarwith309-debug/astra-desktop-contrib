import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { controlSubagent } from '../src/main/subagent-control'

const directories: string[] = []
const servers: ReturnType<typeof createServer>[] = []

async function fixture(serve: (request: IncomingMessage, response: ServerResponse) => Promise<void>, mismatch = false) {
  const server = createServer((req, res) => void serve(req, res).catch(() => res.writeHead(500).end()))
  server.listen(0, '127.0.0.1')
  servers.push(server)
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('fixture address missing')
  const astraUrl = `http://127.0.0.1:${address.port}/astra`
  const session = { environment: 'synthetic', subject: 'fixture', generation: 'generation', astraUrl }
  const dir = await mkdtemp(path.join(os.tmpdir(), 'astra-subagent-control-test-'))
  directories.push(dir)
  const executable = path.join(dir, 'credential-helper')
  await writeFile(executable, `#!${process.execPath}
const { writeFileSync } = require('node:fs');
if (process.argv[2] !== 'auth' || process.argv[3] !== 'credential' || !process.argv.includes('--output-fd')) process.exit(2);
writeFileSync(3, JSON.stringify(${JSON.stringify({
    version: 1, ...session, endpoint: astraUrl, subject: mismatch ? 'other' : session.subject,
    access_token: 'fixture-token', expires_at: Math.floor(Date.now() / 1000) + 600,
  })}));
`)
  await chmod(executable, 0o700)
  return { executable, session, sessionId: 'session-a', parentRunId: 'parent', runId: 'child-a', isCurrent: () => true }
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const json = (response: ServerResponse, body: object) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
const selected = { run_id: 'child-a', parent_run_id: 'parent', session_id: 'session-a', status: 'running' }

describe('exact subagent run control', () => {
  it('guides, pauses and resumes only the selected verified child without creating a new run', async () => {
    const calls: string[] = []
    const intents: unknown[] = []
    let status = 'running'
    const input = await fixture(async (request, response) => {
      calls.push(`${request.method} ${request.url}`)
      expect(request.headers.authorization).toBe('Bearer fixture-token')
      if (request.method === 'GET') {
        json(response, { ...selected, status })
      } else if (request.url?.endsWith('/intents')) {
        const buffers: Buffer[] = []
        for await (const chunk of request) buffers.push(chunk)
        const intent = JSON.parse(Buffer.concat(buffers).toString())
        intents.push(intent)
        json(response, { run_id: 'child-a', intent_id: intent.intent_id, status: 'accepted_remote', event_index: 7 })
      } else if (request.url?.endsWith('/pause')) {
        json(response, { run_id: 'child-a', status: 'paused', previous_status: status, disposition: 'applied' })
        status = 'paused'
      } else if (request.url?.endsWith('/resume')) {
        json(response, { run_id: 'child-a', status: 'running', previous_status: 'paused', disposition: 'applied' })
        status = 'running'
      } else {
        throw new Error(`unexpected mutation: ${request.method} ${request.url}`)
      }
    })
    await expect(controlSubagent({ ...input, command: { action: 'guide', intentId: 'test-intent', text: '只补这个检查' } })).resolves.toBe('accepted')
    await expect(controlSubagent({ ...input, command: { action: 'stop' } })).resolves.toBe('paused')
    await expect(controlSubagent({ ...input, command: { action: 'resume' } })).resolves.toBe('resumed')
    await expect(controlSubagent({ ...input, command: { action: 'resume' } })).rejects.toThrow('原会话中暂停')
    expect(calls).toEqual([
      'GET /astra/chat/runs/child-a', 'POST /astra/chat/runs/child-a/intents',
      'GET /astra/chat/runs/child-a', 'POST /astra/chat/runs/child-a/pause',
      'GET /astra/chat/runs/child-a', 'POST /astra/chat/runs/child-a/resume',
      'GET /astra/chat/runs/child-a',
    ])
    expect(intents).toEqual([{ intent_id: 'test-intent', delivery: 'guide_current_run', input: { content: '只补这个检查' } }])
  })

  it('rejects a mismatched session or credential before attempting a mutation', async () => {
    const calls: string[] = []
    const handler = async (request: IncomingMessage, response: ServerResponse) => {
      calls.push(request.method ?? '')
      json(response, { ...selected, session_id: 'session-b' })
    }
    const input = await fixture(handler)
    await expect(controlSubagent({ ...input, command: { action: 'stop' } })).rejects.toThrow('原会话')
    const other = await fixture(handler, true)
    await expect(controlSubagent({ ...other, command: { action: 'stop' } })).rejects.toThrow('无法授权')
    expect(calls).toEqual(['GET'])
  })

  it('terminates a paused child and surfaces a pending termination', async () => {
    const calls: string[] = []
    let settled = true
    const input = await fixture(async (request, response) => {
      calls.push(`${request.method} ${request.url}`)
      if (request.method === 'GET') json(response, { ...selected, status: 'paused' })
      else json(response, { run_id: 'child-a', status: settled ? 'cancelled' : 'cancelling', execution_settled: settled })
    })
    await expect(controlSubagent({ ...input, command: { action: 'terminate' } })).resolves.toBe('stopped')
    settled = false
    await expect(controlSubagent({ ...input, command: { action: 'terminate' } })).resolves.toBe('stopping')
    expect(calls).toEqual([
      'GET /astra/chat/runs/child-a', 'DELETE /astra/chat/runs/child-a',
      'GET /astra/chat/runs/child-a', 'DELETE /astra/chat/runs/child-a',
    ])
  })

  it('rejects an uncorrelated acknowledgement', async () => {
    const input = await fixture(async (request, response) => {
      if (request.method === 'GET') json(response, selected)
      else json(response, { run_id: 'child-b', status: 'paused', previous_status: 'running', disposition: 'applied' })
    })
    await expect(controlSubagent({ ...input, command: { action: 'stop' } })).rejects.toThrow('回执')
  })
})
