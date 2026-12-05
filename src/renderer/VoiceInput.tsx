import { ui } from '@shared/ui-language'
import { useEffect, useRef, useState } from 'react'
import { App as AntApp, Button, Select, Tooltip } from 'antd'
import { AudioOutlined, CloseOutlined, LoadingOutlined, SettingOutlined, StopOutlined } from '@ant-design/icons'
import type { VoiceInputLocale, VoiceInputState } from '@shared/types'

const initialState: VoiceInputState = { status: 'idle', locale: 'zh-CN', elapsedMs: 0 }

export function VoiceInput({
  disabled,
  onConfigurePermissions,
  onTranscript,
  onPartialText,
}: {
  disabled?: boolean
  onConfigurePermissions: () => void
  onTranscript: (text: string) => void
  onPartialText: (text: string) => void
}) {
  const { message } = AntApp.useApp()
  const [state, setState] = useState<VoiceInputState>(initialState)
  const [busy, setBusy] = useState(false)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    let active = true
    void window.astraDesktop.getVoiceInputState().then((value) => { if (active) setState(value) }).catch(() => undefined)
    const unsubscribe = window.astraDesktop.onVoiceState((value) => { if (active) setState(value) })
    return () => {
      active = false
      mounted.current = false
      unsubscribe()
      void window.astraDesktop.cancelVoiceInput().catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    onPartialText(state.partialText ?? '')
  }, [onPartialText, state.partialText])

  const start = async () => {
    if (busy || disabled) return
    setBusy(true)
    try {
      setState(await window.astraDesktop.startVoiceInput(state.locale))
    } catch (cause) {
      if (mounted.current) message.error(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const stop = async () => {
    if (busy) return
    setBusy(true)
    try {
      const result = await window.astraDesktop.stopVoiceInput()
      if (mounted.current && result.text.trim()) onTranscript(result.text)
    } catch (cause) {
      if (mounted.current && (cause as { code?: string }).code !== 'cancelled') message.error(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const cancel = async () => {
    try {
      await window.astraDesktop.cancelVoiceInput()
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const permissionError = state.code === 'microphone_denied' || state.code === 'speech_denied' || state.code === 'dictation_disabled' || state.code === 'recognizer_unavailable'

  if (state.status === 'recording' || state.status === 'requesting' || state.status === 'transcribing') {
    const recording = state.status === 'recording'
    return (
      <div className="voice-control is-active" aria-live="polite">
        <span className="voice-status">
          {recording ? <AudioOutlined /> : <LoadingOutlined spin />}
          {recording ? ui`录音中 ${formatElapsed(state.elapsedMs)}` : state.status === 'transcribing' ? ui("正在转文字…") : ui("正在请求权限…")}
        </span>
        <Tooltip title={ui("停止并转文字")}><Button type="text" size="small" icon={<StopOutlined />} aria-label={ui("停止语音输入")} disabled={!recording || busy} loading={busy && !recording} onClick={() => void stop()} /></Tooltip>
        <Tooltip title={ui("取消录音")}><Button type="text" size="small" icon={<CloseOutlined />} aria-label={ui("取消语音输入")} onClick={() => void cancel()} /></Tooltip>
      </div>
    )
  }

  return (
    <div className="voice-control">
      <Select
        size="small"
        value={state.locale}
        aria-label={ui("语音语言")}
        className="voice-locale"
        disabled={disabled || busy}
        options={[{ value: 'zh-CN', label: ui("中文") }, { value: 'en-US', label: 'EN' }]}
        onChange={(locale: VoiceInputLocale) => setState((current) => ({ ...current, locale }))}
      />
      <Tooltip title={ui("语音输入（本地转文字）")}><Button type="text" size="small" icon={<AudioOutlined />} aria-label={ui("开始语音输入")} disabled={disabled || busy} loading={busy} onClick={() => void start()} /></Tooltip>
      <Tooltip title={ui("语音权限配置")}><Button type="text" size="small" icon={<SettingOutlined />} aria-label={ui("语音权限配置")} disabled={disabled || busy} onClick={onConfigurePermissions} /></Tooltip>
      {state.status === 'error' && (
        <span className="voice-error" role="alert">
          {state.error || ui("语音输入不可用")}
          {permissionError && <Button type="link" size="small" onClick={onConfigurePermissions}>{ui("一键配置")}</Button>}
        </span>
      )}
    </div>
  )
}

function formatElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}
