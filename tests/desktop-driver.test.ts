import { beforeEach, describe, expect, it, vi } from 'vitest'

const execFileMock = vi.hoisted(() => vi.fn())
const mkdirMock = vi.hoisted(() => vi.fn())
const writeFileMock = vi.hoisted(() => vi.fn())
const getSourcesMock = vi.hoisted(() => vi.fn())
const getMediaAccessStatusMock = vi.hoisted(() => vi.fn())
const thumbnailMock = vi.hoisted(() => ({
  isEmpty: vi.fn(),
  getSize: vi.fn(),
  resize: vi.fn(),
  toPNG: vi.fn(),
}))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return { ...actual, execFile: execFileMock }
})

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, mkdir: mkdirMock, writeFile: writeFileMock }
})

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '/tmp/astra-desktop-driver-test' },
  desktopCapturer: { getSources: getSourcesMock },
  screen: { getPrimaryDisplay: () => ({ id: 1, size: { width: 1440, height: 900 }, scaleFactor: 2 }) },
  systemPreferences: { getMediaAccessStatus: getMediaAccessStatusMock },
}))

import { appleScriptString, buildClickScript, buildKeyScript, buildPasteScript, DesktopAutomationDriver, toDesktopPoint } from '../src/main/desktop-driver'

beforeEach(() => {
  vi.resetAllMocks()
  execFileMock.mockImplementation((_file: string, _args: string[], _options: unknown, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
    callback(null, '', '')
  })
  mkdirMock.mockResolvedValue(undefined)
  writeFileMock.mockResolvedValue(undefined)
  getMediaAccessStatusMock.mockReturnValue('granted')
  thumbnailMock.isEmpty.mockReturnValue(false)
  thumbnailMock.getSize.mockReturnValue({ width: 2880, height: 1800 })
  thumbnailMock.resize.mockReturnValue(thumbnailMock)
  thumbnailMock.toPNG.mockReturnValue(Buffer.from('desktop-png'))
  getSourcesMock.mockResolvedValue([{ display_id: '1', thumbnail: thumbnailMock }])
})

describe('desktop automation driver', () => {
  it('escapes AppleScript strings instead of interpolating executable syntax', () => {
    expect(appleScriptString('say "hello"\nnext')).toBe('"say \\"hello\\"\\nnext"')
    expect(buildPasteScript()).toBe('tell application "System Events" to key code 9 using {command down}')
    expect(buildClickScript(120, 80)).toBe('tell application "System Events" to click at {120, 80}')
  })

  it('builds validated key combinations', () => {
    expect(buildKeyScript('c', ['command'])).toBe('tell application "System Events" to key code 8 using {command down}')
    expect(buildKeyScript('return', [])).toBe('tell application "System Events" to key code 36')
    expect(() => buildKeyScript('c', ['command down'])).toThrow('修饰符无效')
    expect(() => buildKeyScript('not-a-key', [])).toThrow('按键')
  })

  it('keeps the desktop target isolated per conversation', async () => {
    const driver = new DesktopAutomationDriver()
    await driver.activate('TextEdit', undefined, 'conversation-a')
    await driver.activate('Mail', undefined, 'conversation-b')
    execFileMock.mockClear()

    await driver.key('a', ['command'], undefined, 'conversation-a')
    expect(execFileMock).toHaveBeenCalledTimes(1)
    const script = String(execFileMock.mock.calls[0]?.[1]?.[1])
    expect(script).toContain('tell application "TextEdit" to activate')
    expect(script).not.toContain('tell application "Mail" to activate')
  })

  it('does not restore a conversation target after its process is released', async () => {
    const driver = new DesktopAutomationDriver()
    let finishActivation: ((error: Error | null, stdout: string, stderr: string) => void) | undefined
    execFileMock.mockImplementation((_file: string, _args: string[], _options: unknown, callback: (error: Error | null, stdout: string, stderr: string) => void) => {
      finishActivation = callback
    })
    const pending = driver.activate('TextEdit', undefined, 'conversation-a')
    const rejection = expect(pending).rejects.toThrow('会话已关闭')
    await vi.waitFor(() => expect(execFileMock).toHaveBeenCalled())

    driver.releaseConversation('conversation-a')
    finishActivation?.(null, '', '')
    await rejection
    await expect(driver.key('a', [], undefined, 'conversation-a')).rejects.toThrow('desktop_activate')
  })

  it('requires each conversation to activate an app before desktop input', async () => {
    const driver = new DesktopAutomationDriver()
    await expect(driver.key('a', [], undefined, 'conversation-a')).rejects.toThrow('desktop_activate')
    expect(execFileMock).not.toHaveBeenCalled()
  })

  it('converts physical screenshot coordinates to macOS screen points', async () => {
    expect(toDesktopPoint(2000, 1000, 2, 'physical')).toEqual({ x: 1000, y: 500 })
    const driver = new DesktopAutomationDriver()
    await expect(driver.click(2000, 1000, undefined, '', 'physical')).resolves.toEqual({ x: 1000, y: 500 })
    expect(() => driver.click(1440, 900)).toThrow('超出屏幕范围')
  })

  it('captures the primary display through Electron without spawning screencapture', async () => {
    const otherThumbnail = { ...thumbnailMock, toPNG: vi.fn(() => Buffer.from('wrong-display')) }
    getSourcesMock.mockResolvedValue([
      { display_id: '2', thumbnail: otherThumbnail },
      { display_id: '1', thumbnail: thumbnailMock },
    ])
    const driver = new DesktopAutomationDriver()

    const result = await driver.screenshot()

    expect(getMediaAccessStatusMock).toHaveBeenCalledWith('screen')
    expect(getSourcesMock).toHaveBeenCalledWith({ types: ['screen'], thumbnailSize: { width: 2880, height: 1800 } })
    expect(execFileMock).not.toHaveBeenCalled()
    expect(writeFileMock).toHaveBeenCalledTimes(1)
    const [filePath, png, options] = writeFileMock.mock.calls[0]
    expect(String(filePath)).toContain('/tmp/astra-desktop-driver-test/automation/screenshots/desktop-')
    expect(png).toEqual(Buffer.from('desktop-png'))
    expect(options).toEqual({ flag: 'wx' })
    expect(result).toEqual({ path: filePath, width: 2880, height: 1800, scaleFactor: 2 })
  })

  it('fails clearly when recording permission is denied and recovers after authorization', async () => {
    getMediaAccessStatusMock.mockReturnValue('denied')
    const driver = new DesktopAutomationDriver()

    await expect(driver.screenshot()).rejects.toThrow('录屏权限')
    expect(driver.getState().error).toContain('系统设置')
    expect(getSourcesMock).not.toHaveBeenCalled()
    expect(writeFileMock).not.toHaveBeenCalled()
    expect(execFileMock).not.toHaveBeenCalled()

    getMediaAccessStatusMock.mockReturnValue('granted')
    await expect(driver.screenshot()).resolves.toMatchObject({ width: 2880, height: 1800 })
    expect(writeFileMock).toHaveBeenCalledTimes(1)
  })

  it('rejects missing and empty capture results without writing a screenshot', async () => {
    const driver = new DesktopAutomationDriver()
    getSourcesMock.mockResolvedValueOnce([])
    await expect(driver.screenshot()).rejects.toThrow('未能捕获主显示器')

    thumbnailMock.isEmpty.mockReturnValue(true)
    await expect(driver.screenshot()).rejects.toThrow('未能捕获主显示器')
    expect(writeFileMock).not.toHaveBeenCalled()
  })

  it('discards an image if screen recording permission is lost during capture', async () => {
    getMediaAccessStatusMock.mockReturnValueOnce('granted').mockReturnValueOnce('denied')
    await expect(new DesktopAutomationDriver().screenshot()).rejects.toThrow('录屏权限')
    expect(writeFileMock).not.toHaveBeenCalled()
  })

  it('rejects a lone capture from a different display', async () => {
    getSourcesMock.mockResolvedValueOnce([{ display_id: '2', thumbnail: thumbnailMock }])
    await expect(new DesktopAutomationDriver().screenshot()).rejects.toThrow('未能捕获主显示器')
    expect(writeFileMock).not.toHaveBeenCalled()
  })

  it('resizes thumbnails to the physical coordinate space used by clicks', async () => {
    thumbnailMock.getSize.mockReturnValue({ width: 1440, height: 900 })
    await expect(new DesktopAutomationDriver().screenshot()).resolves.toMatchObject({ width: 2880, height: 1800, scaleFactor: 2 })
    expect(thumbnailMock.resize).toHaveBeenCalledWith({ width: 2880, height: 1800, quality: 'best' })
  })

  it('releases the action queue after a screen capture times out', async () => {
    vi.useFakeTimers()
    try {
      getSourcesMock.mockReturnValueOnce(new Promise(() => undefined))
      const driver = new DesktopAutomationDriver()
      const failed = expect(driver.screenshot()).rejects.toThrow('桌面截图超时')
      const next = driver.screenshot()
      await vi.advanceTimersByTimeAsync(15_000)
      await failed
      await expect(next).resolves.toMatchObject({ width: 2880, height: 1800 })
      expect(writeFileMock).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not write a capture that finishes after cancellation', async () => {
    let finishSources: ((sources: unknown[]) => void) | undefined
    getSourcesMock.mockReturnValue(new Promise((resolve) => { finishSources = resolve }))
    const controller = new AbortController()
    const driver = new DesktopAutomationDriver()
    const pending = driver.screenshot(controller.signal)
    await vi.waitFor(() => expect(getSourcesMock).toHaveBeenCalledTimes(1))
    const rejection = expect(pending).rejects.toThrow('已停止')

    controller.abort()
    finishSources?.([{ display_id: '1', thumbnail: thumbnailMock }])

    await rejection
    expect(writeFileMock).not.toHaveBeenCalled()
  })

  it('blocks automatic input while the user has taken over', async () => {
    const driver = new DesktopAutomationDriver()
    expect(driver.takeover().mode).toBe('human')
    await expect(driver.type('should not run')).rejects.toThrow('人工接管')
    expect(driver.resume().mode).toBe('idle')
    expect(driver.stop().mode).toBe('stopped')
    await expect(driver.type('should not run')).rejects.toThrow('已停止')
    expect(driver.resume().mode).toBe('idle')
  })
})
