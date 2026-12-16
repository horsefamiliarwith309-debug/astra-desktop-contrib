import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { runCli } from './cli'

export type LatexPreviewResult = {
  pdfDataUrl?: string
  pdfStale: boolean
  compileError?: string
}

export type LatexPreviewOptions = {
  executable: string
  cacheRoot: string
  run?: typeof runCli
}

function errorDetail(error: unknown): string {
  const value = error as { stderr?: unknown; stdout?: unknown; message?: unknown }
  const output = String(value?.stderr || value?.stdout || value?.message || error)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .trim()
  return output.split('\n').slice(-16).join('\n').slice(-6000) || '未知编译错误'
}

export async function compileLatexPreview(sourcePath: string, options: LatexPreviewOptions): Promise<LatexPreviewResult> {
  const key = createHash('sha256').update(sourcePath).digest('hex')
  const cacheDirectory = path.join(options.cacheRoot, key)
  const cachedPdf = path.join(cacheDirectory, 'last-good.pdf')
  const readCached = async () => {
    try {
      return await readFile(cachedPdf)
    } catch {
      return null
    }
  }
  const failure = async (error: unknown): Promise<LatexPreviewResult> => {
    const cached = await readCached()
    return {
      ...(cached ? { pdfDataUrl: `data:application/pdf;base64,${cached.toString('base64')}` } : {}),
      pdfStale: cached !== null,
      compileError: `LaTeX 编译失败：${errorDetail(error)}`,
    }
  }

  let temporary = ''
  try {
    await mkdir(cacheDirectory, { recursive: true })
    temporary = await mkdtemp(path.join(cacheDirectory, 'compile-'))
    const input = path.join(temporary, 'main.tex')
    await writeFile(input, await readFile(sourcePath))
    const run = options.run || runCli
    await run(options.executable, [input, '--outdir', temporary, '--untrusted'], temporary, 300_000)
    const pdf = await readFile(path.join(temporary, 'main.pdf'))
    if (pdf.length > 20_000_000) throw new Error('编译后的 PDF 超过 20 MB，暂不支持内嵌预览。')
    await rename(path.join(temporary, 'main.pdf'), cachedPdf)
    return { pdfDataUrl: `data:application/pdf;base64,${pdf.toString('base64')}`, pdfStale: false }
  } catch (error) {
    return failure(error)
  } finally {
    if (temporary) await rm(temporary, { recursive: true, force: true }).catch(() => {})
  }
}
