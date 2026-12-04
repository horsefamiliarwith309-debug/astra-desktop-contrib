import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

const source = readFileSync(new URL('../scripts/adhoc-sign.cjs', import.meta.url), 'utf8')

function runHook(details: string, status: number, preview = false) {
  const execFileSync = vi.fn()
  const exports = {} as { default: (context: unknown) => Promise<void> }
  runInNewContext(source, {
    exports,
    process: { env: { ASTRA_DESKTOP_PREVIEW_SIGNING: preview ? '1' : '' } },
    require: (name: string) => name === 'node:path' ? path : {
      spawnSync: () => ({ status, stdout: '', stderr: details }),
      execFileSync,
    },
  })
  const result = exports.default({
    electronPlatformName: 'darwin',
    appOutDir: '/output',
    packager: { appInfo: { productFilename: 'Astra Desktop' } },
  })
  return { result, execFileSync }
}

it('preserves the existing Developer ID signature in a signed build', async () => {
  const { result, execFileSync } = runHook('Authority=Developer ID Application: Example\n', 0)
  await expect(result).resolves.toBeUndefined()
  expect(execFileSync).toHaveBeenCalledTimes(1)
  expect(execFileSync.mock.calls[0][1][0]).toBe('--verify')
})

it('signs an unsigned preview only when explicitly selected', async () => {
  const unsigned = '/output/Astra Desktop.app: code object is not signed at all\n'
  const official = runHook(unsigned, 1)
  await expect(official.result).rejects.toThrow('Developer ID')
  expect(official.execFileSync).not.toHaveBeenCalled()
  const preview = runHook(unsigned, 1, true)
  await preview.result
  expect(preview.execFileSync.mock.calls.map(([, args]) => args[0])).toEqual(['--force', '--verify'])
})

it('fails inspection errors without touching the signature', async () => {
  const { result, execFileSync } = runHook('Permission denied', 1, true)
  await expect(result).rejects.toThrow('Permission denied')
  expect(execFileSync).not.toHaveBeenCalled()
})

it.each(['Signature=adhoc\n', 'Authority=Developer ID Application: Example\n'])('reseals a previously signed preview (%j)', async (signature) => {
  const { result, execFileSync } = runHook(signature, 0, true)
  await result
  expect(execFileSync.mock.calls.map(([, args]) => args.slice(0, -1))).toEqual([
    ['--force', '--deep', '--sign', '-'],
    ['--verify', '--deep', '--strict'],
  ])
})
