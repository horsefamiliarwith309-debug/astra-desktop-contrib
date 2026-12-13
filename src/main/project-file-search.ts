import { opendir } from 'node:fs/promises'
import path from 'node:path'

const ignoredDirectories = new Set(['.git', 'node_modules', '.venv', '.cache', 'vendor'])
const MAX_ENTRIES = 50_000

async function indexProject(root: string): Promise<string[]> {
  const files: string[] = []
  const pending = ['']
  let scanned = 0
  while (pending.length && scanned < MAX_ENTRIES) {
    const directory = pending.pop()!
    let entries
    try {
      entries = await opendir(path.join(root, directory))
    } catch (error) {
      if (!directory) throw error
      continue
    }
    for await (const entry of entries) {
      if (++scanned > MAX_ENTRIES) break
      const relative = path.join(directory, entry.name)
      if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) pending.push(relative)
      if (entry.isFile()) files.push(relative)
    }
  }
  return files
}

const indexes = new Map<string, { until: number; files: Promise<string[]> }>()

export async function searchProjectFiles(root: string, input: string): Promise<string[]> {
  const query = input.normalize('NFKC').toLowerCase().trim()
  if (!query) return []
  let index = indexes.get(root)
  if (!index || Date.now() >= index.until) {
    if (indexes.size >= 8) indexes.delete(indexes.keys().next().value!)
    const files = indexProject(root).catch((error) => {
      if (indexes.get(root)?.files === files) indexes.delete(root)
      throw error
    })
    index = { until: Date.now() + 10_000, files }
    indexes.set(root, index)
  }
  const matches: Array<{ relative: string; rank: number }> = []
  const terms = query.split(/\s+/)
  for (const relative of await index.files) {
    const normalized = relative.normalize('NFKC').toLowerCase()
    if (!terms.every((term) => normalized.includes(term))) continue
    const name = path.basename(normalized)
    matches.push({ relative, rank: name === query ? 0 : name.startsWith(query) ? 1 : 2 })
  }
  return matches.sort((a, b) => a.rank - b.rank || a.relative.length - b.relative.length || a.relative.localeCompare(b.relative))
    .slice(0, 30).map(({ relative }) => relative)
}
