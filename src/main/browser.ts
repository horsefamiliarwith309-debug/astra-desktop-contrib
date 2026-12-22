import { BrowserWindow, WebContentsView, nativeImage, session } from 'electron'
import { createHash } from 'node:crypto'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { conversationTargetKey, type BrowserBounds, type BrowserSnapshot, type ConversationTarget } from '@shared/types'
import type { BrowserDownloadResult, BrowserPageContent, BrowserScreenshotResult } from '@shared/automation'
import { automationDownloadRoot, automationScreenshotRoot } from './automation-paths'
import { DEFAULT_BROWSER_URL, isAllowedBrowserUrl, normalizeBrowserUrl } from './browser-policy'

const INITIAL_BOUNDS: BrowserBounds = { x: 0, y: 0, width: 800, height: 600 }
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 30_000

export type BrowserActionOptions = { visible?: boolean }

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error('浏览器自动化已取消。')
}

function waitForDelay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    throwIfAborted(signal)
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, milliseconds)
    const onAbort = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(new Error('浏览器自动化已取消。'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

type PendingDownload = {
  resolve: (value: BrowserDownloadResult) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
  item?: Electron.DownloadItem
}

export class BrowserManager {
  private view: WebContentsView | null = null
  private bounds = INITIAL_BOUNDS
  private disposed = false
  private visibilityVersion = 0
  private error = ''
  private checking = false
  private checkPromise: Promise<void> | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private pendingDownload: PendingDownload | null = null
  private downloadHandler: ((event: Electron.Event, item: Electron.DownloadItem) => void) | null = null

  private readonly partition: string

  constructor(private readonly owner: BrowserWindow, private readonly scope: string) {
    this.partition = `persist:astra-browser-${createHash('sha256').update(scope).digest('hex')}`
  }

  async open(url = DEFAULT_BROWSER_URL, signal?: AbortSignal, options: BrowserActionOptions = {}): Promise<BrowserSnapshot> {
    const visibilityVersion = this.visibilityVersion
    return this.exclusive(async () => {
      throwIfAborted(signal)
      if (options.visible !== false && visibilityVersion !== this.visibilityVersion) return this.state()
      this.ensureView()
      if (options.visible !== false) this.attach()
      const contents = this.view!.webContents
      if (!contents.getURL() || contents.getURL() === 'about:blank') {
        this.error = ''
        const onAbort = (): void => contents.stop()
        signal?.addEventListener('abort', onAbort, { once: true })
        try {
          await contents.loadURL(normalizeBrowserUrl(url))
        } catch (error) {
          if (signal?.aborted) throw new Error('浏览器自动化已取消。')
          if (!/ERR_ABORTED.*\(-3\)/i.test(error instanceof Error ? error.message : String(error))) throw error
        } finally {
          signal?.removeEventListener('abort', onAbort)
        }
      }
      throwIfAborted(signal)
      return this.state()
    }, signal)
  }

  async close(): Promise<void> {
    this.visibilityVersion += 1
    if (!this.view) return
    if (!this.owner.isDestroyed() && this.owner.contentView.children.includes(this.view)) {
      this.owner.contentView.removeChildView(this.view)
    }
    this.view.setVisible(false)
  }

  async navigate(value: string): Promise<BrowserSnapshot> {
    const url = normalizeBrowserUrl(value)
    this.ensureView()
    this.startNavigation(url)
    return this.state()
  }

  async navigateAndWait(value: string, signal?: AbortSignal, options: BrowserActionOptions = {}): Promise<BrowserSnapshot> {
    const visibilityVersion = this.visibilityVersion
    return this.exclusive(async () => {
      throwIfAborted(signal)
      if (options.visible !== false && visibilityVersion !== this.visibilityVersion) return this.state()
      const url = normalizeBrowserUrl(value)
      const contents = this.activeContents(options.visible !== false)
      this.error = ''
      const onAbort = (): void => contents.stop()
      signal?.addEventListener('abort', onAbort, { once: true })
      try {
        await contents.loadURL(url)
        await this.waitForLoad(15_000, signal, options.visible !== false)
        throwIfAborted(signal)
        return this.state()
      } catch (error) {
        if (signal?.aborted) throw new Error('浏览器自动化已取消。')
        if (/ERR_ABORTED.*\(-3\)/i.test(error instanceof Error ? error.message : String(error))) return this.state()
        throw error
      } finally {
        signal?.removeEventListener('abort', onAbort)
      }
    }, signal)
  }

  async back(): Promise<void> {
    this.view?.webContents.goBack()
  }

  async forward(): Promise<void> {
    this.view?.webContents.goForward()
  }

  async reload(): Promise<void> {
    const contents = this.activeContents()
    if (!this.error) {
      contents.reload()
      return
    }
    if (this.checkPromise) return this.checkPromise
    const url = contents.getURL()
    if (!url || url === 'about:blank') {
      contents.reload()
      return
    }
    this.checking = true
    this.emitState()
    const checking = (async () => {
      try {
        await contents.loadURL(url)
        this.error = ''
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        if (!/ERR_ABORTED.*\(-3\)/i.test(text)) this.error = text
      } finally {
        this.checking = false
        this.checkPromise = null
        this.emitState()
      }
    })()
    this.checkPromise = checking
    return checking
  }

  async stop(): Promise<void> {
    this.view?.webContents.stop()
  }

  async resize(input: BrowserBounds): Promise<void> {
    return this.exclusive(async () => {
      if (![input.x, input.y, input.width, input.height].every(Number.isFinite) || input.width <= 0 || input.height <= 0) {
        throw new Error('浏览器视口尺寸无效。')
      }
      const content = this.owner.getContentBounds()
      const x = Math.max(0, Math.min(Math.round(input.x), content.width))
      const y = Math.max(0, Math.min(Math.round(input.y), content.height))
      const width = Math.max(1, Math.min(Math.round(input.width), content.width - x))
      const height = Math.max(1, Math.min(Math.round(input.height), content.height - y))
      this.bounds = { x, y, width, height }
      if (this.view) this.view.setBounds(this.bounds)
    })
  }

  async readPage(signal?: AbortSignal, options: BrowserActionOptions = {}): Promise<BrowserPageContent> {
    return this.exclusive(async () => {
      throwIfAborted(signal)
      const contents = this.activeContents(options.visible !== false)
      await this.waitForLoad(15_000, signal, options.visible !== false)
      const page = await contents.executeJavaScript(`(() => {
        const text = document.body?.innerText || ''
        const links = [...document.querySelectorAll('a[href]')].slice(0, 100).map((link) => ({
          text: (link.innerText || link.getAttribute('aria-label') || '').trim().slice(0, 160),
          href: new URL(link.href, location.href).href,
        }))
        const fields = [...document.querySelectorAll('input, textarea, select')].slice(0, 50).map((field) => ({
          name: field.getAttribute('name') || '',
          type: field.getAttribute('type') || field.tagName.toLowerCase(),
          label: (field.labels?.[0]?.innerText || field.getAttribute('aria-label') || field.getAttribute('placeholder') || '').trim().slice(0, 160),
        }))
        return { url: location.href, title: document.title, text: text.slice(0, 20000), truncated: text.length > 20000, links, fields }
      })()`) as BrowserPageContent
      throwIfAborted(signal)
      return page
    }, signal)
  }

  async screenshot(signal?: AbortSignal, options: BrowserActionOptions = {}): Promise<BrowserScreenshotResult> {
    return this.exclusive(async () => {
      throwIfAborted(signal)
      const contents = this.activeContents(options.visible !== false)
      await this.waitForLoad(15_000, signal, options.visible !== false)
      await this.waitForViewport(contents, signal)
      await this.waitForPaint(contents, signal)
      const png = await this.captureViewport(contents)
      throwIfAborted(signal)
      const image = nativeImage.createFromBuffer(png)
      if (image.isEmpty()) throw new Error('浏览器截图为空。')
      const root = automationScreenshotRoot()
      await mkdir(root, { recursive: true })
      const filePath = path.join(root, `${crypto.randomUUID()}.png`)
      await writeFile(filePath, png)
      const size = image.getSize()
      throwIfAborted(signal)
      return { path: filePath, width: size.width, height: size.height }
    }, signal)
  }

  async click(input: { selector?: string; text?: string; x?: number; y?: number }, signal?: AbortSignal, options: BrowserActionOptions = {}): Promise<{ x: number; y: number }> {
    return this.exclusive(async () => {
      throwIfAborted(signal)
      const contents = this.activeContents(options.visible !== false)
      await this.waitForLoad(15_000, signal, options.visible !== false)
      const background = options.visible === false
      let clickedInPage = false
      let point: { x: number; y: number }
      if (typeof input.x === 'number' || typeof input.y === 'number') {
        const x = input.x
        const y = input.y
        if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= this.bounds.width || y >= this.bounds.height) {
          throw new Error('浏览器点击坐标超出当前视口。')
        }
        point = { x, y }
        if (background) {
          clickedInPage = await contents.executeJavaScript(`(() => {
            const element = document.elementFromPoint(${x}, ${y})
            if (!element) return false
            if (typeof element.click === 'function') element.click()
            else element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
            return true
          })()`) === true
          if (!clickedInPage) throw new Error('没有找到要点击的页面元素。')
        }
      } else {
        const selector = typeof input.selector === 'string' ? input.selector.trim() : ''
        const text = typeof input.text === 'string' ? input.text.trim() : ''
        if (Boolean(selector) === Boolean(text)) throw new Error('请提供 CSS 选择器、可见文本或视口坐标。')
        const clickedPoint = await contents.executeJavaScript(`(() => {
          const selector = ${JSON.stringify(selector)}
          const text = ${JSON.stringify(text.toLowerCase())}
          const background = ${background}
          const element = selector
            ? document.querySelector(selector)
            : [...document.querySelectorAll('a, button, input, textarea, select, [role="button"], [role="link"]')].find((item) => (
              (item.innerText || item.getAttribute('aria-label') || item.getAttribute('placeholder') || '').toLowerCase().includes(text)
            ))
          if (!element) return null
          element.scrollIntoView({ block: 'center', inline: 'center' })
          const rect = element.getBoundingClientRect()
          if (background) {
            if (typeof element.click === 'function') element.click()
            else element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
          }
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, clicked: background }
        })()`) as { x: number; y: number; clicked?: boolean } | null
        if (!clickedPoint) throw new Error('没有找到要点击的页面元素。')
        point = { x: clickedPoint.x, y: clickedPoint.y }
        clickedInPage = clickedPoint.clicked === true
      }
      throwIfAborted(signal)
      if (!background) {
        contents.sendInputEvent({ type: 'mouseDown', x: point.x, y: point.y, button: 'left', clickCount: 1 })
        contents.sendInputEvent({ type: 'mouseUp', x: point.x, y: point.y, button: 'left', clickCount: 1 })
      }
      await waitForDelay(120, signal)
      throwIfAborted(signal)
      return point
    }, signal)
  }

  async type(input: { selector: string; text: string; clear?: boolean }, signal?: AbortSignal, options: BrowserActionOptions = {}): Promise<{ selector: string; length: number }> {
    return this.exclusive(async () => {
      throwIfAborted(signal)
      const contents = this.activeContents(options.visible !== false)
      await this.waitForLoad(15_000, signal, options.visible !== false)
      const selector = input.selector.trim()
      if (!selector) throw new Error('请输入框的 CSS 选择器。')
      const result = await contents.executeJavaScript(`(() => {
        const selector = ${JSON.stringify(selector)}
        const text = ${JSON.stringify(input.text)}
        const clear = ${Boolean(input.clear)}
        const element = document.querySelector(selector)
        if (!element) return null
        element.focus()
        if (element.isContentEditable) {
          element.innerText = clear ? text : (element.innerText || '') + text
        } else if (element.tagName === 'SELECT') {
          element.value = text
        } else {
          const view = element.ownerDocument.defaultView
          const prototype = element.tagName === 'TEXTAREA' ? view.HTMLTextAreaElement.prototype : view.HTMLInputElement.prototype
          const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
          if (setter) setter.call(element, clear ? text : (element.value || '') + text)
          else element.value = clear ? text : (element.value || '') + text
        }
        element.dispatchEvent(new Event('input', { bubbles: true }))
        element.dispatchEvent(new Event('change', { bubbles: true }))
        return { selector, length: text.length }
      })()`) as { selector: string; length: number } | null
      if (!result) throw new Error('没有找到要输入的页面元素。')
      throwIfAborted(signal)
      return result
    }, signal)
  }

  async download(input: { url?: string; selector?: string }, signal?: AbortSignal, options: BrowserActionOptions = {}): Promise<BrowserDownloadResult> {
    return this.exclusive(async () => {
      throwIfAborted(signal)
      const contents = this.activeContents(options.visible !== false)
      await this.waitForLoad(15_000, signal, options.visible !== false)
      const url = typeof input.url === 'string' ? normalizeBrowserUrl(input.url) : ''
      const selector = typeof input.selector === 'string' ? input.selector.trim() : ''
      if (Boolean(url) === Boolean(selector)) throw new Error('请提供下载网址或当前页面中的下载链接选择器。')
      const result = new Promise<BrowserDownloadResult>((resolve, reject) => {
        let settled = false
        let timer: NodeJS.Timeout | null = null
        let pending: PendingDownload | null = null
        const cleanup = (): void => {
          if (timer) clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          if (this.pendingDownload === pending) this.pendingDownload = null
        }
        const finishResolve = (value: BrowserDownloadResult): void => {
          if (settled) return
          settled = true
          cleanup()
          resolve(value)
        }
        const finishReject = (error: Error): void => {
          if (settled) return
          settled = true
          pending?.item?.cancel()
          cleanup()
          reject(error)
        }
        const onAbort = (): void => finishReject(new Error('浏览器自动化已取消。'))
        timer = setTimeout(() => finishReject(new Error('下载等待超时。')), DOWNLOAD_TIMEOUT_MS)
        pending = { resolve: finishResolve, reject: finishReject, timer }
        this.pendingDownload = pending
        signal?.addEventListener('abort', onAbort, { once: true })
        if (signal?.aborted) onAbort()
      })
      void result.catch(() => undefined)
      try {
        throwIfAborted(signal)
        if (url) contents.downloadURL(url)
        else {
          const href = await contents.executeJavaScript(`(() => {
            const element = document.querySelector(${JSON.stringify(selector)})
            return element?.href || ''
          })()`) as string
          if (!href) throw new Error('没有找到下载链接。')
          contents.downloadURL(normalizeBrowserUrl(href))
        }
        return await result
      } catch (error) {
        const pending = this.pendingDownload
        if (pending) {
          clearTimeout(pending.timer)
          pending.item?.cancel()
          this.pendingDownload = null
          pending.reject(error instanceof Error ? error : new Error('下载失败。'))
        }
        throw error
      }
    }, signal)
  }

  private async captureViewport(contents: Electron.WebContents): Promise<Buffer> {
    // Capture the renderer's viewport while its view stays detached from the window.
    const protocol = contents.debugger
    const attach = !protocol.isAttached()
    if (attach) protocol.attach('1.3')
    try {
      const { data } = await protocol.sendCommand('Page.captureScreenshot', {
        format: 'png', fromSurface: true, captureBeyondViewport: false,
      }) as { data: string }
      return Buffer.from(data, 'base64')
    } finally {
      if (attach && !contents.isDestroyed() && protocol.isAttached()) protocol.detach()
    }
  }

  private async waitForViewport(contents: Electron.WebContents, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal)
    await contents.executeJavaScript(`new Promise((resolve) => {
      const expected = ${JSON.stringify({ width: this.bounds.width, height: this.bounds.height })}
      const deadline = Date.now() + 2_000
      const check = () => {
        if (innerWidth === expected.width && innerHeight === expected.height) return resolve()
        if (Date.now() >= deadline) return resolve()
        setTimeout(check, 16)
      }
      check()
    })`)
    throwIfAborted(signal)
  }

  private async waitForPaint(contents: Electron.WebContents, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal)
    await contents.executeJavaScript(`new Promise((resolve) => {
      const painted = () => requestAnimationFrame(() => requestAnimationFrame(resolve))
      if (document.fonts?.ready) Promise.race([document.fonts.ready, new Promise((done) => setTimeout(done, 500))]).then(painted)
      else painted()
      // Hidden Electron views may suspend animation frames; do not hang capture.
      setTimeout(resolve, 750)
    })`)
    throwIfAborted(signal)
  }

  async waitForLoad(timeoutMs = 15_000, signal?: AbortSignal, visible = true): Promise<void> {
    throwIfAborted(signal)
    const contents = this.activeContents(visible)
    const deadline = Date.now() + timeoutMs
    while (contents.isLoading() && Date.now() < deadline) {
      await waitForDelay(Math.min(100, Math.max(0, deadline - Date.now())), signal)
    }
    throwIfAborted(signal)
    if (this.error) throw new Error(this.error)
  }

  destroy(): void {
    this.disposed = true
    const view = this.view
    this.view = null
    if (this.downloadHandler) {
      session.fromPartition(this.partition).removeListener('will-download', this.downloadHandler)
      this.downloadHandler = null
    }
    if (this.pendingDownload) {
      clearTimeout(this.pendingDownload.timer)
      this.pendingDownload.item?.cancel()
      this.pendingDownload.reject(new Error('内置浏览器已关闭。'))
      this.pendingDownload = null
    }
    if (view) {
      if (!this.owner.isDestroyed() && this.owner.contentView.children.includes(view)) {
        this.owner.contentView.removeChildView(view)
      }
      if (!view.webContents.isDestroyed()) view.webContents.close()
    }
  }

  private exclusive<T>(action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const executeAction = async (): Promise<T> => {
      throwIfAborted(signal)
      const result = await action()
      throwIfAborted(signal)
      return result
    }
    const result = this.queue.then(executeAction, executeAction)
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }

  private activeContents(visible = true): Electron.WebContents {
    this.ensureView()
    if (visible) this.attach()
    return this.view!.webContents
  }

  private ensureView(): WebContentsView {
    if (this.disposed) throw new Error('内置浏览器已关闭。')
    if (this.view) return this.view
    const view = new WebContentsView({
      webPreferences: {
        partition: this.partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
      },
    })
    view.setBounds(this.bounds)
    this.view = view
    const contents = view.webContents
    const browserSession = session.fromPartition(this.partition)
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    browserSession.setPermissionCheckHandler(() => false)
    this.downloadHandler = (_event, item) => this.handleDownload(item)
    browserSession.on('will-download', this.downloadHandler)

    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedBrowserUrl(url)) this.startNavigation(url)
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event, url) => {
      if (!isAllowedBrowserUrl(url)) {
        event.preventDefault()
        this.error = '已阻止不安全的跳转。'
        this.emitState()
      }
    })
    contents.on('did-start-loading', () => {
      if (!this.checking) this.error = ''
      this.emitState()
    })
    contents.on('did-stop-loading', () => this.emitState())
    contents.on('did-navigate', () => this.emitState())
    contents.on('did-navigate-in-page', () => this.emitState())
    contents.on('page-title-updated', () => this.emitState())
    contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) {
        this.error = description || '页面加载失败。'
        this.emitState()
      }
    })
    contents.on('render-process-gone', (_event, details) => {
      this.error = details.reason === 'killed' ? '页面进程已停止。' : '页面渲染进程异常退出。'
      this.emitState()
    })
    return view
  }

  private handleDownload(item: Electron.DownloadItem): void {
    const pending = this.pendingDownload
    if (!pending) {
      item.cancel()
      return
    }
    if (pending.item) {
      item.cancel()
      pending.item.cancel()
      clearTimeout(pending.timer)
      this.pendingDownload = null
      pending.reject(new Error('页面尝试同时下载多个文件。'))
      return
    }
    pending.item = item
    const filename = path.basename(item.getFilename()).replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 120) || 'download'
    const directory = automationDownloadRoot()
    void mkdir(directory, { recursive: true }).then(() => {
      if (this.pendingDownload !== pending) {
        item.cancel()
        return
      }
      const filePath = path.join(directory, `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${filename}`)
      item.setSavePath(filePath)
      const exceedsLimit = (): boolean => item.getTotalBytes() > MAX_DOWNLOAD_BYTES || item.getReceivedBytes() > MAX_DOWNLOAD_BYTES
      if (exceedsLimit()) {
        item.cancel()
        clearTimeout(pending.timer)
        this.pendingDownload = null
        pending.reject(new Error('下载文件超过 100 MB 限制。'))
        return
      }
      item.on('updated', () => {
        if (exceedsLimit()) item.cancel()
      })
      item.on('done', async (_event, state) => {
        if (this.pendingDownload !== pending) return
        clearTimeout(pending.timer)
        this.pendingDownload = null
        if (state !== 'completed') {
          pending.reject(new Error(exceedsLimit() ? '下载文件超过 100 MB 限制。' : state === 'cancelled' ? '下载已取消。' : '下载中断。'))
          return
        }
        const size = await stat(filePath).then((info) => info.size).catch(() => 0)
        if (size > MAX_DOWNLOAD_BYTES) {
          await rm(filePath, { force: true })
          pending.reject(new Error('下载文件超过 100 MB 限制。'))
          return
        }
        pending.resolve({ path: filePath, filename, size })
      })
    }).catch((error: unknown) => {
      item.cancel()
      pending.reject(error instanceof Error ? error : new Error('下载目录创建失败。'))
    })
  }

  private attach(): void {
    if (!this.view) return
    if (!this.owner.contentView.children.includes(this.view)) this.owner.contentView.addChildView(this.view)
    this.view.setVisible(true)
    this.view.setBounds(this.bounds)
  }

  private startNavigation(url: string): void {
    this.error = ''
    void this.view!.webContents.loadURL(url).catch((error: unknown) => {
      const text = error instanceof Error ? error.message : String(error)
      if (/ERR_ABORTED.*\(-3\)/i.test(text)) return
      this.error = text
      this.emitState()
    })
    this.emitState()
  }

  private state(): BrowserSnapshot {
    const contents = this.view?.webContents
    return {
      url: contents?.getURL() || '',
      title: contents?.getTitle() || '',
      loading: contents?.isLoading() || false,
      canGoBack: contents?.navigationHistory.canGoBack() || false,
      canGoForward: contents?.navigationHistory.canGoForward() || false,
      error: this.error,
      checking: this.checking,
    }
  }

  private emitState(): void {
    if (this.owner.isDestroyed()) return
    this.owner.webContents.send('astra:browserState', { scope: this.scope, state: this.state() })
  }
}

export class ConversationBrowsers {
  private readonly browsers = new Map<string, BrowserManager>()
  private foreground: string | undefined

  constructor(private readonly owner: BrowserWindow) {}

  get(target: ConversationTarget): BrowserManager {
    const key = conversationTargetKey(target)
    let browser = this.browsers.get(key)
    if (!browser) {
      browser = new BrowserManager(this.owner, key)
      this.browsers.set(key, browser)
    }
    return browser
  }

  async open(target: ConversationTarget, url?: string): Promise<BrowserSnapshot> {
    this.hideOther(target)
    this.foreground = conversationTargetKey(target)
    return this.get(target).open(url)
  }

  async close(target: ConversationTarget): Promise<void> {
    const key = conversationTargetKey(target)
    if (this.foreground === key) this.foreground = undefined
    await this.browsers.get(key)?.close()
  }

  hideOther(target: ConversationTarget): void {
    if (!this.foreground || this.foreground === conversationTargetKey(target)) return
    void this.browsers.get(this.foreground)?.close()
    this.foreground = undefined
  }

  remove(target: ConversationTarget): void {
    const key = conversationTargetKey(target)
    if (this.foreground === key) this.foreground = undefined
    this.browsers.get(key)?.destroy()
    this.browsers.delete(key)
  }

  destroy(): void {
    for (const browser of this.browsers.values()) browser.destroy()
    this.browsers.clear()
    this.foreground = undefined
  }
}
