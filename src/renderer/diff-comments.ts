export type DiffLine = {
  text: string
  file?: string
  hunk?: number
  oldLine?: number
  newLine?: number
}

function gitPath(value: string, prefix: string): string | undefined {
  const name = value.split('\t')[0]
  // Quoted legacy paths are left read-only when there is no indexed file name.
  return name.startsWith(prefix) && name.length > prefix.length ? name.slice(prefix.length) : undefined
}

export function indexDiff(patch: string, indexedPath?: string): DiffLine[] {
  let file = indexedPath
  let previous: string | undefined
  let oldLine = 0
  let newLine = 0
  let oldRemaining = 0
  let newRemaining = 0
  let hunk: number | undefined
  return patch.split('\n').map((text, index) => {
    if (text.startsWith('diff --git ')) {
      file = indexedPath
      previous = undefined
      hunk = undefined
    }
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text)
    if (header) {
      oldLine = Number(header[1])
      oldRemaining = Number(header[2] ?? 1)
      newLine = Number(header[3])
      newRemaining = Number(header[4] ?? 1)
      hunk = index
      return { text }
    }
    if (hunk !== undefined && (oldRemaining > 0 || newRemaining > 0)) {
      if (text.startsWith('-') && oldRemaining > 0) {
        oldRemaining -= 1
        return { text, file, hunk, oldLine: oldLine++ }
      }
      if (text.startsWith('+') && newRemaining > 0) {
        newRemaining -= 1
        return { text, file, hunk, newLine: newLine++ }
      }
      if (text.startsWith(' ') && oldRemaining > 0 && newRemaining > 0) {
        oldRemaining -= 1
        newRemaining -= 1
        return { text, file, hunk, oldLine: oldLine++, newLine: newLine++ }
      }
      if (text === '\\ No newline at end of file') return { text, file, hunk }
    }
    hunk = undefined
    if (text.startsWith('--- ')) previous = gitPath(text.slice(4), 'a/')
    if (text.startsWith('+++ ')) file = indexedPath ?? gitPath(text.slice(4), 'b/') ?? previous
    return { text }
  })
}

export function diffCommentContext(lines: DiffLine[], first: number, last: number) {
  const start = Math.min(first, last)
  const end = Math.max(first, last)
  const selection = lines.slice(start, end + 1)
  const file = lines[start]?.file
  if (!file || selection.length === 0 || selection.some((item) => item.file !== file || item.hunk !== lines[start].hunk)) return null
  const old = selection.flatMap((line) => line.oldLine === undefined ? [] : [line.oldLine])
  const added = selection.flatMap((line) => line.newLine === undefined ? [] : [line.newLine])
  const range = (numbers: number[]) => numbers.length === 0 ? undefined
    : numbers.length === 1 ? String(numbers[0]) : `${numbers[0]}–${numbers[numbers.length - 1]}`
  const snippet = selection.map((line) => line.text).join('\n')
  if (snippet.length > 12000) return null
  return { file, oldLines: range(old), newLines: range(added), snippet }
}
