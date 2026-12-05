import english from './locales/en-US.json'
import spanish from './locales/es-ES.json'
import traditionalChinese from './locales/zh-TW.json'

const languageNames = {
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文（台灣）',
  'en-US': 'English',
  'es-ES': 'Español',
}

export type UiLanguage = keyof typeof languageNames
export const uiLanguageOptions = (Object.keys(languageNames) as UiLanguage[])
  .map((value) => ({ value, label: languageNames[value] }))

const catalogs: Record<Exclude<UiLanguage, 'zh-CN'>, Readonly<Record<string, string>>> = {
  'zh-TW': traditionalChinese,
  'en-US': english,
  'es-ES': spanish,
}
let language: UiLanguage = 'zh-CN'
const productKeys: Readonly<Record<string, string>> = {
  'Task stopped.': '任务已停止。',
  'Astra task failed.': 'Astra 任务失败。',
  'Conversation not found.': '找不到会话。',
  'Project not found.': '找不到项目。',
  'Queued message not found.': '找不到排队消息。',
}

export function isUiLanguage(value: unknown): value is UiLanguage {
  return typeof value === 'string' && Object.hasOwn(languageNames, value)
}

export function getUiLanguage(): UiLanguage {
  return language
}

export function setUiLanguage(value: unknown): UiLanguage {
  language = isUiLanguage(value) ? value : 'zh-CN'
  return language
}

function interpolate(pattern: string, values: readonly unknown[]): string {
  return pattern.replace(/\{(\d+)\}/g, (token, index: string) => (
    Number(index) < values.length ? String(values[Number(index)]) : token
  ))
}

export function ui(value: string | TemplateStringsArray, ...values: unknown[]): string {
  const key = typeof value === 'string'
    ? value
    : value.reduce((text, part, index) => text + (index ? `{${index - 1}}` : '') + part, '')
  const catalog = language === 'zh-CN' ? undefined : catalogs[language]
  const translated = catalog && Object.hasOwn(catalog, key) ? catalog[key] : key
  return values.length ? interpolate(translated, values) : translated
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&')
let productPatterns: Array<{ pattern: RegExp; key: string; slots: number[] }> | undefined

/** Translate product-owned statuses received from the main process, retaining their dynamic fields. */
export function productText(text: string): string
export function productText(text: string | undefined): string | undefined
export function productText(text: string | undefined): string | undefined {
  if (!text) return text
  if (Object.hasOwn(productKeys, text)) return language === 'en-US' ? text : ui(productKeys[text])
  if (language === 'zh-CN') return text
  if (!/\p{Script=Han}/u.test(text)) return text
  if (Object.hasOwn(english, text)) return ui(text)
  productPatterns ??= Object.keys(english)
    .filter((key) => /\{\d+\}/.test(key))
    .sort((a, b) => b.replace(/\{\d+\}/g, '').length - a.replace(/\{\d+\}/g, '').length)
    .map((key) => {
      const slots: number[] = []
      const parts = key.split(/\{(\d+)\}/g)
      const pattern = parts.map((part, index) => {
        if (index % 2 === 0) return escapeRegExp(part)
        slots.push(Number(part))
        return '([\\s\\S]*?)'
      }).join('')
      return { pattern: new RegExp(`^${pattern}$`, 'u'), key, slots }
    })
  for (const { pattern, key, slots } of productPatterns) {
    const match = pattern.exec(text)
    if (!match) continue
    const values: string[] = []
    slots.forEach((slot, index) => { values[slot] = match[index + 1] })
    return ui(key, ...values)
  }
  return text
}
