import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const version = '0.17.0'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outputRoot = path.join(root, 'vendor', 'tectonic', version)
const targets = [
  {
    directory: 'darwin-arm64',
    archive: `tectonic-${version}-aarch64-apple-darwin.tar.gz`,
    sha256: 'a3f1cac7c5678f01661a92212f58480ae3b0634115d880dbc59e2953ded45667',
  },
  {
    directory: 'darwin-x64',
    archive: `tectonic-${version}-x86_64-apple-darwin.tar.gz`,
    sha256: '7c90ef5b6ddb1eb1937e4337add5237b79338e4b9676459fa91187d24d6cdf80',
  },
]

for (const target of targets) {
  const destination = path.join(outputRoot, target.directory)
  const executable = path.join(destination, 'tectonic')
  if (existsSync(executable)) {
    console.log(`Tectonic ${version} already prepared: ${target.directory}`)
    continue
  }
  const url = `https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${version}/${target.archive}`
  console.log(`Downloading Tectonic ${version}: ${target.directory}`)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Tectonic download failed (${response.status}): ${url}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== target.sha256) throw new Error(`Tectonic checksum mismatch: ${target.directory}`)
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'astra-tectonic-'))
  try {
    const archive = path.join(temporary, target.archive)
    await writeFile(archive, bytes)
    execFileSync('tar', ['-xzf', archive, '-C', temporary])
    const entries = await readdir(temporary, { recursive: true })
    const relative = entries.find((entry) => entry === 'tectonic' || entry.endsWith('/tectonic'))
    if (!relative) throw new Error(`Tectonic executable missing from ${target.archive}`)
    await mkdir(destination, { recursive: true })
    const next = path.join(destination, '.tectonic.next')
    await copyFile(path.join(temporary, relative), next)
    await chmod(next, 0o755)
    await rename(next, executable)
    const installed = await readFile(executable)
    if (installed.length === 0) throw new Error(`Tectonic executable is empty: ${target.directory}`)
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
