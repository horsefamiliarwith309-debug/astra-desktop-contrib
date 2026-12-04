import { delay } from './turn-recovery'

export const MAX_RECONNECT_ATTEMPTS = 5

export function isTransientConnectionError(value: unknown): boolean {
  const text = value instanceof Error ? value.message : String(value)
  if (/unauthori[sz]ed|forbidden|auth.*(?:changed|generation)|permission denied|commit.?unknown|projection.*failed/i.test(text)) return false
  return /network|fetch failed|connection|connect.*(?:reset|refused|closed)|socket|ECONN|ETIMEDOUT|EAI_AGAIN|ENET|EHOST|timed?\s*out|stream.*(?:disconnect|closed|ended|error)|连接.*(?:断|失败)|网络/i.test(text)
}

/** Only re-observe the accepted run. Never repeat turn/start or invoke a tool. */
export async function observeWithReconnect<T extends { done: boolean }>({
  probe, accept, alive, progress, wait = delay,
}: {
  probe: () => Promise<T>
  accept: (observation: T) => Promise<void>
  alive: () => boolean
  progress: (attempt: number | null) => Promise<void>
  wait?: (ms: number) => Promise<void>
}): Promise<void> {
  let failures = 0
  while (alive()) {
    await progress(failures + 1)
    await wait(Math.min(500 * 2 ** failures, 8_000))
    if (!alive()) return
    let observation: T
    try {
      observation = await probe()
    } catch (error) {
      if (!alive()) return
      failures++
      if (failures >= MAX_RECONNECT_ATTEMPTS || !isTransientConnectionError(error)) throw error
      continue
    }
    if (!alive()) return
    failures = 0
    await progress(null)
    await accept(observation)
    if (observation.done) return
    // A readable running task is connected; ordinary polling is not another failed attempt.
    while (alive()) {
      await wait(1_000)
      if (!alive()) return
      try { observation = await probe() } catch (error) {
        if (!isTransientConnectionError(error)) throw error
        failures = 1
        break
      }
      if (!alive()) return
      await accept(observation)
      if (observation.done) return
    }
  }
}
