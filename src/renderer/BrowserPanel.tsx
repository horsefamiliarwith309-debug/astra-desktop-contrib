import { ui } from '@shared/ui-language'
import { useEffect, useRef, useState } from 'react'
import { Button, Input, Tooltip } from 'antd'
import { ArrowLeftOutlined, ArrowRightOutlined, CloseOutlined, GlobalOutlined, LockOutlined, ReloadOutlined, StopOutlined } from '@ant-design/icons'
import { conversationTargetKey, type BrowserSnapshot, type ConversationTarget } from '@shared/types'

const EMPTY_BROWSER: BrowserSnapshot = {
  url: '',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  error: '',
  checking: false,
}

/** Used by the chat workspace to show and control the isolated embedded browser. */
export function BrowserPanel({ target, onClose }: { target: ConversationTarget; onClose: () => void }) {
  // Navigation events arrive asynchronously from the main-process WebContentsView.
  const [browser, setBrowser] = useState<BrowserSnapshot>(EMPTY_BROWSER)
  // The address field remains editable while navigation events update the page.
  const [address, setAddress] = useState('')
  const viewportRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const scope = conversationTargetKey(target)
    let mounted = true
    const unsubscribe = window.astraDesktop.onBrowserState((event) => {
      if (event.scope === scope) setBrowser(event.state)
    })
    void window.astraDesktop.browser.open(target).then((state) => {
      if (mounted) setBrowser(state)
    }).catch((error: unknown) => {
      if (mounted) setBrowser((current) => ({ ...current, error: error instanceof Error ? error.message : String(error) }))
    })
    return () => {
      mounted = false
      unsubscribe()
      void window.astraDesktop.browser.close(target)
    }
  }, [target])

  useEffect(() => setAddress(browser.url), [browser.url])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const resize = () => {
      const bounds = viewport.getBoundingClientRect()
      void window.astraDesktop.browser.resize(target, {
        x: bounds.left,
        y: bounds.top,
        width: bounds.width,
        height: bounds.height,
      })
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(viewport)
    window.addEventListener('resize', resize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', resize)
    }
  }, [target])

  const run = (action: () => Promise<unknown>) => {
    void action().catch((error: unknown) => {
      setBrowser((current) => ({ ...current, error: error instanceof Error ? error.message : String(error) }))
    })
  }

  return (
    <section className="browser-panel" aria-label={ui("内置浏览器")}>
      <div className="browser-toolbar">
        <div className="browser-nav">
          <Tooltip title={ui("后退")}><Button type="text" size="small" icon={<ArrowLeftOutlined />} disabled={!browser.canGoBack} onClick={() => run(() => window.astraDesktop.browser.back(target))} aria-label={ui("浏览器后退")} /></Tooltip>
          <Tooltip title={ui("前进")}><Button type="text" size="small" icon={<ArrowRightOutlined />} disabled={!browser.canGoForward} onClick={() => run(() => window.astraDesktop.browser.forward(target))} aria-label={ui("浏览器前进")} /></Tooltip>
          <Tooltip title={browser.loading ? ui("停止加载") : ui("刷新")}>
            <Button type="text" size="small" icon={browser.loading ? <StopOutlined /> : <ReloadOutlined />} onClick={() => run(() => browser.loading ? window.astraDesktop.browser.stop(target) : window.astraDesktop.browser.reload(target))} aria-label={browser.loading ? ui("停止加载") : ui("刷新页面")} />
          </Tooltip>
        </div>
        <Input
          size="small"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          onPressEnter={() => run(() => window.astraDesktop.browser.navigate(target, address))}
          prefix={browser.url.startsWith('https://') ? <LockOutlined /> : <GlobalOutlined />}
          placeholder={ui("输入网址")}
          aria-label={ui("浏览器地址")}
          className="browser-address"
        />
        <Tooltip title={ui("关闭浏览器")}><Button type="text" size="small" icon={<CloseOutlined />} onClick={onClose} aria-label={ui("关闭浏览器")} /></Tooltip>
      </div>
      <div className="browser-caption"><GlobalOutlined /><span>{browser.title || ui("内置浏览器")}</span><span>{browser.loading ? ui("加载中…") : ui("独立配置")}</span></div>
      {browser.error && (
        <div className="browser-error" role="alert">
          <span>{browser.error}</span>
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={browser.checking}
            onClick={() => run(() => window.astraDesktop.browser.reload(target))}
            aria-label={ui("手动检查连接")}
          >
            {browser.checking ? ui("检查中…") : ui("手动检查")}
          </Button>
        </div>
      )}
      <div className="browser-viewport" ref={viewportRef} aria-label={ui("浏览器页面")} />
    </section>
  )
}
