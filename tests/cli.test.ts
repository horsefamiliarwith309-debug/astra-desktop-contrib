import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { findExecutable, isProfileLoginError, loginAstra, readAuth, readModels, refreshCredentials, requireSupportedVersion, startThreadWithAuthRecovery, supportsMoiCliGeneration } from '../src/main/cli'

const profileError = "profile 'moi-environment-ext_account' is not logged in"

describe('CLI compatibility', () => {
  it.each(['astra 0.2.15', 'astra 0.2.16', 'astra 0.3.0'])('accepts %s', (output) => {
    expect(requireSupportedVersion(output)).toBe(output.slice(6))
  })

  it.each(['astra 0.1.99', 'astra 0.2.4', 'unknown version'])('provides installation guidance for %s', (output) => {
    expect(() => requireSupportedVersion(output)).toThrow(/0\.2\.15.*ASTRA_DESKTOP_BIN/)
  })

  it('reports an invalid configured executable instead of silently falling back to PATH', async () => {
    vi.stubEnv('ASTRA_DESKTOP_BIN', '/dev/null/not-an-astra-executable')
    try {
      await expect(findExecutable()).rejects.toThrow('ASTRA_DESKTOP_BIN 指向的 Astra CLI 不可执行')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('filters inactive models out of the desktop picker', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'astra-model-catalog-'))
    const executable = path.join(root, 'catalog.mjs')
    try {
      await writeFile(executable, `#!/usr/bin/env node\nconsole.log(JSON.stringify({ items: [${JSON.stringify({ name: 'active-model', is_active: true })}, ${JSON.stringify({ name: 'inactive-model', is_active: false })}] }))`, { mode: 0o700 })
      await chmod(executable, 0o700)
      await expect(readModels(executable)).resolves.toMatchObject([{ name: 'active-model', active: true }])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it.each([true, false])('detects optional MOI generation support without starting a task (supported=%s)', async (supported) => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'astra-cli-capability-'))
    const executable = path.join(root, 'astra.mjs')
    try {
      const args = ['--expected-auth-generation', '00000000-0000-0000-0000-000000000000', '--help']
      await writeFile(executable, `#!${process.execPath}\n
        if (JSON.stringify(process.argv.slice(2)) !== ${JSON.stringify(JSON.stringify(args))}) process.exit(20)
        ${supported ? 'process.exit(0)' : "console.error('unexpected argument --expected-auth-generation'); process.exit(2)"}
      `, { mode: 0o700 })
      await expect(supportsMoiCliGeneration(executable)).resolves.toBe(supported)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('does not hide unrelated MOI generation probe failures', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'astra-cli-capability-'))
    const executable = path.join(root, 'astra.mjs')
    try {
      await writeFile(executable, `#!${process.execPath}\nconsole.error('credential backend unavailable'); process.exit(7)\n`, { mode: 0o700 })
      await expect(supportsMoiCliGeneration(executable)).rejects.toMatchObject({ code: 7 })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('startThreadWithAuthRecovery', () => {
  it('waits for credential refresh and retries a rejected thread start once', async () => {
    const request = vi.fn()
      .mockRejectedValueOnce(new Error(profileError))
      .mockResolvedValueOnce({ thread: { id: 'thread-recovered' } })
    const refresh = vi.fn().mockResolvedValue(undefined)

    await expect(startThreadWithAuthRecovery({ request }, refresh)).resolves.toEqual({
      thread: { id: 'thread-recovered' },
    })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenNthCalledWith(1, 'thread/start', {})
    expect(request).toHaveBeenNthCalledWith(2, 'thread/start', {})
  })

  it('does not retry thread creation when credential recovery fails', async () => {
    const request = vi.fn().mockRejectedValue(new Error(profileError))
    const refresh = vi.fn().mockRejectedValue(new Error('previous token rotation was interrupted; run astra login'))

    await expect(startThreadWithAuthRecovery({ request }, refresh)).rejects.toThrow('run astra login')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('does not refresh or retry for unrelated thread start failures', async () => {
    const request = vi.fn().mockRejectedValue(new Error('service unavailable'))
    const refresh = vi.fn()

    await expect(startThreadWithAuthRecovery({ request }, refresh)).rejects.toThrow('service unavailable')
    expect(refresh).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('matches only the CLI pre-admission profile login failure', () => {
    expect(isProfileLoginError(new Error(profileError))).toBe(true)
    expect(isProfileLoginError(new Error('MOI session is logged out; run astra login'))).toBe(false)
    expect(isProfileLoginError(new Error('profile has no server-issued account_id'))).toBe(false)
  })
})

describe('MOI CLI contract', () => {
  const publishedSession = {
    version: 1, state: 'signed_in', environment: 'deployment',
    astra_url: 'https://astra.example.test', subject: 'account', generation: 'login-1',
  }

  async function cliFixture(contents: string, verify: (executable: string) => Promise<void>) {
    const root = await mkdtemp(path.join(os.tmpdir(), 'astra-desktop-auth-'))
    const executable = path.join(root, 'astra')
    try {
      await writeFile(executable, `#!${process.execPath}\nif (process.argv.includes('--help')) process.exit(0)\n${contents}\n`, { mode: 0o700 })
      await verify(executable)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  it.each(['signed_in', 'refresh_in_progress', 'reauthentication_required'] as const)(
    'reads %s with the published identity', async (state) => {
      const output = { ...publishedSession, state }
      await cliFixture(`
        if (process.argv.slice(2).join(' ') !== 'auth status --json') process.exit(20)
        console.log(${JSON.stringify(JSON.stringify(output))})
      `, async (exe) => {
        await expect(readAuth(exe)).resolves.toEqual({
          state,
          session: { environment: 'deployment', astraUrl: 'https://astra.example.test', subject: 'account', generation: 'login-1' },
        })
      })
    },
  )

  it('reports a failed status read without inferring sign-in from text', async () => {
    await cliFixture("console.error('credential store unreadable'); process.exit(7)", async (exe) => {
      await expect(readAuth(exe)).rejects.toThrow('读取 astra auth status --json 失败（7）。credential store unreadable')
    })
  })

  it.each([true, false])('passes the captured generation to credential refresh only when supported (supported=%s)', async (generationSupported) => {
    const session = {
      astraUrl: publishedSession.astra_url, environment: publishedSession.environment,
      subject: publishedSession.subject, generation: publishedSession.generation, generationSupported,
    }
    const args = [
      '--api-url', session.astraUrl,
      ...(generationSupported ? ['--expected-auth-generation', session.generation] : []),
      'refresh',
    ]
    await cliFixture(`
      if (JSON.stringify(process.argv.slice(2)) !== ${JSON.stringify(JSON.stringify(args))}) process.exit(20)
      console.error('refresh failed')
      process.exit(1)
    `, async (exe) => {
      await expect(refreshCredentials(exe, path.dirname(exe), session)).rejects.toMatchObject({
        message: 'refresh failed',
        cause: { code: 1, stderr: 'refresh failed\n' },
      })
    })
  })

  it('runs one-click Astra login without deployment or generation arguments', async () => {
    await cliFixture(`
      if (JSON.stringify(process.argv.slice(2)) !== ${JSON.stringify(JSON.stringify(['login']))}) process.exit(20)
      if (process.stdin.isTTY) process.exit(21)
      process.stdin.resume()
      process.stdin.once('end', () => {
        console.error('Open https://uc.example.test/auth?state=private-state&nonce=private-nonce')
        console.error('UC authorization denied')
        process.exit(9)
      })
    `, async (exe) => {
      await expect(loginAstra(exe)).rejects.toThrow(
        /^astra login 失败（9）。Open \[授权链接已隐藏\]\nUC authorization denied$/,
      )
    })
  })
})
