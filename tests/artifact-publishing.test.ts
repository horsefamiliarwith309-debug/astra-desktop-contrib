import { describe, expect, it, vi } from 'vitest'
import type { BrowserManager } from '../src/main/browser'
import type { DesktopAutomationDriver } from '../src/main/desktop-driver'
import { AutomationService } from '../src/main/automation-service'

describe('publish_artifact automation action', () => {
  it('publishes each image only to its authorized conversation', async () => {
    const publish = vi.fn(async (conversationId: string, sourcePath: string) => ({ conversationId, sourcePath }))
    const service = new AutomationService(
      () => { throw new Error('browser must not be used') },
      {} as DesktopAutomationDriver,
      publish,
    )

    await expect(service.execute('publish_artifact', { path: '/自动化/第一 张.png' }, undefined, 'conversation-a'))
      .resolves.toEqual({ conversationId: 'conversation-a', sourcePath: '/自动化/第一 张.png' })
    await expect(service.execute('publish_artifact', { path: '/自动化/第二张.png' }, undefined, 'conversation-b'))
      .resolves.toEqual({ conversationId: 'conversation-b', sourcePath: '/自动化/第二张.png' })
    expect(publish.mock.calls).toEqual([
      ['conversation-a', '/自动化/第一 张.png'],
      ['conversation-b', '/自动化/第二张.png'],
    ])
  })

  it('rejects an unbound conversation and an empty source path before publishing', async () => {
    const publish = vi.fn()
    const service = new AutomationService(
      () => ({} as BrowserManager),
      {} as DesktopAutomationDriver,
      publish,
    )

    await expect(service.execute('publish_artifact', { path: '/tmp/image.png' })).rejects.toThrow('必须关联当前会话')
    await expect(service.execute('publish_artifact', { path: '' }, undefined, 'conversation-a')).rejects.toThrow('图片路径无效')
    expect(publish).not.toHaveBeenCalled()
  })
})
