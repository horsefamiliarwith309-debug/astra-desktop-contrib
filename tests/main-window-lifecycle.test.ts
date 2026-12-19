import { describe, expect, it, vi } from 'vitest'
import { MainWindowLifecycle } from '../src/main/main-window-lifecycle'

describe('main window lifecycle', () => {
  it('holds early activation until IPC startup is ready and shares initial creation', async () => {
    const events: string[] = []
    let hasWindow = false
    const lifecycle = new MainWindowLifecycle(() => hasWindow, async () => {
      events.push('create window')
      await Promise.resolve()
      hasWindow = true
    })

    const activated = lifecycle.activate()
    await Promise.resolve()
    expect(events).toEqual([])

    events.push('register IPC')
    lifecycle.markReady()
    const startup = lifecycle.createWindow()
    await Promise.all([activated, startup])

    expect(events).toEqual(['register IPC', 'create window'])
    await lifecycle.activate()
    expect(events).toEqual(['register IPC', 'create window'])
  })

  it('deduplicates concurrent activation and creation while the first window is pending', async () => {
    let hasWindow = false
    let finishCreation: (() => void) | undefined
    const create = vi.fn(() => new Promise<void>((resolve) => {
      hasWindow = true
      finishCreation = resolve
    }))
    const lifecycle = new MainWindowLifecycle(() => hasWindow, create)
    lifecycle.markReady()

    const first = lifecycle.createWindow()
    let secondResolved = false
    const second = lifecycle.createWindow().then(() => {
      secondResolved = true
    })
    const activated = lifecycle.activate()
    await Promise.resolve()
    await Promise.resolve()
    expect(create).toHaveBeenCalledTimes(1)
    expect(secondResolved).toBe(false)

    finishCreation?.()
    await Promise.all([first, second, activated])
    await lifecycle.createWindow()
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('creates one new window after the previous window closes', async () => {
    let hasWindow = false
    const create = vi.fn(async () => {
      hasWindow = true
    })
    const lifecycle = new MainWindowLifecycle(() => hasWindow, create)
    lifecycle.markReady()

    await lifecycle.activate()
    hasWindow = false
    await lifecycle.activate()

    expect(create).toHaveBeenCalledTimes(2)
  })

  it('clears a failed creation so a later activation can retry', async () => {
    let hasWindow = false
    const create = vi.fn()
      .mockRejectedValueOnce(new Error('renderer load failed'))
      .mockImplementationOnce(async () => {
        hasWindow = true
      })
    const lifecycle = new MainWindowLifecycle(() => hasWindow, create)
    lifecycle.markReady()

    await expect(lifecycle.activate()).rejects.toThrow('renderer load failed')
    await expect(lifecycle.activate()).resolves.toBeUndefined()

    expect(create).toHaveBeenCalledTimes(2)
  })
})
