import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

function indexState(directory: string): 'missing' | 'empty' | 'history' | 'unreadable' {
  const file = path.join(directory, 'workspace.json')
  if (!existsSync(file)) return 'missing'
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(data.conversations)) return 'unreadable'
    return data.conversations.length > 0 ? 'history' : 'empty'
  } catch { return 'unreadable' }
}

/** Keep the original index and absolute snapshot paths together; never move or overwrite them. */
export function desktopUserDataPath(appData: string, current: string, explicit: boolean): string {
  if (explicit) return current
  const canonical = path.join(appData, 'astra-desktop')
  const currentState = indexState(current)
  if (currentState === 'history' || currentState === 'unreadable') return current
  const candidates = [canonical, path.join(appData, 'Astra Desktop')]
  const existing = candidates.find((directory) => indexState(directory) === 'history')
  if (existing) return existing
  // A corrupt established index must remain visible as an error, never become a fresh empty app.
  const damaged = candidates.find((directory) => indexState(directory) === 'unreadable')
  return damaged || canonical
}

export function updateLaunchArgs(args: string[], userData: string): string[] {
  const kept: string[] = []
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--user-data-dir') { index++; continue }
    if (args[index].startsWith('--user-data-dir=')) continue
    kept.push(args[index])
  }
  return [...kept, `--user-data-dir=${userData}`]
}
