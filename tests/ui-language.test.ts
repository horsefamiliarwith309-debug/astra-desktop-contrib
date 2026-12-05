import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import english from '../src/shared/locales/en-US.json'
import spanish from '../src/shared/locales/es-ES.json'
import traditionalChinese from '../src/shared/locales/zh-TW.json'
import { afterEach, describe, expect, it } from 'vitest'
import { isUiLanguage, productText, setUiLanguage, ui } from '../src/shared/ui-language'

afterEach(() => setUiLanguage('zh-CN'))

describe('interface language', () => {
  it('switches static and interpolated copy without translating user material', () => {
    expect(ui('界面语言')).toBe('界面语言')
    setUiLanguage('en-US')
    expect(ui('界面语言')).toBe('Interface language')
    expect(ui`分支来源：${'用户自己写的标题'}`).toContain('用户自己写的标题')
    expect(productText('用户自己的工单编号')).toBe('用户自己的工单编号')
    expect(productText('此会话仅可查看')).toBe('This conversation is read-only.')
    setUiLanguage('zh-CN')
    expect(ui('界面语言')).toBe('界面语言')
  })

  it('localizes product messages in the additional languages and preserves their arguments', () => {
    expect(isUiLanguage('constructor')).toBe(false)
    expect(setUiLanguage('zh-TW')).toBe('zh-TW')
    expect(ui('界面语言')).toBe('介面語言')
    expect(productText('Astra task failed.')).toBe('Astra 任務失敗。')
    expect(setUiLanguage('es-ES')).toBe('es-ES')
    expect(ui('界面语言')).toBe('Idioma de la interfaz')
    expect(productText('Astra task failed.')).toBe('La tarea de Astra ha fallado.')
    expect(productText('分支来源：自订标题')).toBe('Conversación de origen: 自订标题')
    expect(productText('我输入的原文')).toBe('我输入的原文')
  })

  it('keeps the same keys and interpolation slots in every translation catalog', () => {
    const slots = (value: string) => (value.match(/\{\d+\}/g) || []).sort().join()
    for (const catalog of [english, spanish, traditionalChinese]) {
      expect(Object.keys(catalog).sort()).toEqual(Object.keys(english).sort())
      expect(Object.entries(catalog).filter(([key, value]) => slots(key) !== slots(value))).toEqual([])
    }
  })

  it('provides English copy for every explicitly localized renderer and main-process string', () => {
    const missing: string[] = []
    for (const directory of ['src/renderer', 'src/main']) {
      for (const file of readdirSync(directory).filter((name) => /\.tsx?$/.test(name))) {
        const path = `${directory}/${file}`
        const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
        const check = (node: ts.Node) => {
          let key: string | undefined
          if (ts.isCallExpression(node) && node.expression.getText(source) === 'ui') {
            const [argument] = node.arguments
            if (argument && ts.isStringLiteral(argument)) key = argument.text
          }
          if (ts.isTaggedTemplateExpression(node) && node.tag.getText(source) === 'ui') {
            const template = node.template
            key = ts.isTemplateExpression(template)
              ? template.head.text + template.templateSpans.map((span, index) => `{${index}}${span.literal.text}`).join('')
              : template.text
          }
          if (key && /\p{Script=Han}/u.test(key) && !Object.hasOwn(english, key)) missing.push(`${file}: ${key}`)
          ts.forEachChild(node, check)
        }
        check(source)
      }
    }
    expect(missing).toEqual([])
  })

})
