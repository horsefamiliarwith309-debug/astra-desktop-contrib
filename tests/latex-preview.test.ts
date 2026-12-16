import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { compileLatexPreview } from '../src/main/latex-preview'

const roots: string[] = []

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'astra-latex-preview-'))
  roots.push(root)
  const source = path.join(root, 'source.tex')
  await writeFile(source, '\\documentclass{article}\n\\begin{document}ok\\end{document}\n')
  return { root, source }
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('LaTeX preview', () => {
  it('keeps source compilation isolated and returns the generated PDF', async () => {
    const { root, source } = await fixture()
    const pdf = Buffer.from('%PDF-1.4\ncompiled fixture')
    const calls: string[][] = []
    const result = await compileLatexPreview(source, {
      executable: '/fixed/tectonic',
      cacheRoot: path.join(root, 'cache'),
      run: async (executable, args) => {
        calls.push([executable, ...args])
        await writeFile(path.join(args[2], 'main.pdf'), pdf)
        return { stdout: '', stderr: '' }
      },
    })
    expect(result.pdfStale).toBe(false)
    expect(result.compileError).toBeUndefined()
    expect(result.pdfDataUrl).toBe(`data:application/pdf;base64,${pdf.toString('base64')}`)
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe('/fixed/tectonic')
    expect(calls[0]).toContain('--untrusted')
    expect(calls[0]).not.toContain('--shell-escape')
    expect(calls[0][1]).not.toBe(source)
  })

  it('returns an explicit error without a PDF on the first failure', async () => {
    const { root, source } = await fixture()
    const result = await compileLatexPreview(source, {
      executable: '/fixed/tectonic',
      cacheRoot: path.join(root, 'cache'),
      run: async () => { throw Object.assign(new Error('compile failed'), { stderr: 'bad control sequence' }) },
    })
    expect(result.pdfDataUrl).toBeUndefined()
    expect(result.pdfStale).toBe(false)
    expect(result.compileError).toContain('LaTeX 编译失败')
    expect(result.compileError).toContain('bad control sequence')
  })

  it('retains the last successful PDF and its bytes after a later failure', async () => {
    const { root, source } = await fixture()
    const pdf = Buffer.from('%PDF-1.4\nlast good')
    const options = {
      executable: '/fixed/tectonic',
      cacheRoot: path.join(root, 'cache'),
    }
    const success = await compileLatexPreview(source, {
      ...options,
      run: async (_executable, args) => {
        await writeFile(path.join(args[2], 'main.pdf'), pdf)
        return { stdout: '', stderr: '' }
      },
    })
    await writeFile(source, '\\documentclass{article}\n\\begin{document}\\broken\n')
    const failure = await compileLatexPreview(source, {
      ...options,
      run: async () => { throw Object.assign(new Error('compile failed'), { stderr: 'broken input' }) },
    })
    expect(failure.pdfStale).toBe(true)
    expect(failure.pdfDataUrl).toBe(success.pdfDataUrl)
    expect(failure.compileError).toContain('broken input')
    const cacheKey = createHash('sha256').update(source).digest('hex')
    expect(await readFile(path.join(options.cacheRoot, cacheKey, 'last-good.pdf'))).toEqual(pdf)
  })
})
