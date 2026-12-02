import { buildQuery, CHUNK, parseResponse, type Info, type RateLimit } from './github'

// A failed lookup is retried after this long, or the cache time if shorter.
const RETRY_MS = 60_000
// Entries older than this are dropped when the cache is saved.
const KEEP_MS = 24 * 60 * 60_000

export type Entry = { at: number; info: Info | null; failed?: true }

export type Totals = { points: number; queries: number; refs: number }

export type Stats = {
  total: Totals
  days: Record<string, Totals>
  rate?: RateLimit & { at: number }
  lastError?: { at: number; message: string }
}

/** What the enhancer reaches the world through: built from the calling hook's `$`. */
export type Io = {
  now: () => Promise<number>
  gh: (query: string) => Promise<{ exitCode: number; stdout: string; stderr: string }>
  load: (key: string) => Promise<unknown>
  save: (key: string, value: unknown) => Promise<void>
  redraw: () => void
}

const emptyTotals = (): Totals => ({ points: 0, queries: 0, refs: 0 })

export const dayOf = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** `owner/repo#n` keys, the cache and the queue of lookups, shared by every hook. */
export function createEnhancer(ttlMs: number) {
  let cache: Record<string, Entry> = {}
  let stats: Stats = { total: emptyTotals(), days: {} }
  let loaded: Promise<void> | undefined
  const queued = new Set<string>()
  const inFlight = new Set<string>()

  const load = (io: Io) =>
    (loaded ??= (async () => {
      const c = await io.load('cache')
      const s = await io.load('stats')
      if (c && typeof c === 'object') cache = { ...(c as Record<string, Entry>), ...cache }
      if (s && typeof s === 'object') stats = s as Stats
    })())

  const isFresh = (e: Entry, now: number) =>
    now - e.at < (e.failed ? Math.min(RETRY_MS, ttlMs) : ttlMs)

  /** What is known for each key now (stale included), queueing a lookup for any not fresh. */
  async function peek(io: Io, keys: readonly string[]): Promise<Map<string, Info | null | undefined>> {
    await load(io)
    const now = await io.now()
    const out = new Map<string, Info | null | undefined>()
    for (const key of keys) {
      const entry = cache[key]
      out.set(key, entry?.info ?? (entry ? null : undefined))
      if ((!entry || !isFresh(entry, now)) && !inFlight.has(key)) queued.add(key)
    }
    return out
  }

  function count(now: number, points: number, refs: number) {
    const day = (stats.days[dayOf(now)] ??= emptyTotals())
    for (const t of [stats.total, day]) {
      t.points += points
      t.queries += 1
      t.refs += refs
    }
  }

  /** Runs every queued lookup: one query per repo and CHUNK numbers. */
  async function flush(io: Io): Promise<void> {
    if (queued.size === 0) return
    await load(io)
    const byRepo = new Map<string, number[]>()
    for (const key of queued) {
      const [repo = '', n = ''] = key.split('#')
      byRepo.set(repo, [...(byRepo.get(repo) ?? []), Number(n)])
      inFlight.add(key)
    }
    queued.clear()
    let changed = false
    for (const [repo, numbers] of byRepo) {
      for (let i = 0; i < numbers.length; i += CHUNK) {
        const chunk = numbers.slice(i, i + CHUNK)
        const keys = chunk.map(n => `${repo}#${n}`)
        try {
          const ran = await io.gh(buildQuery(repo, chunk))
          const now = await io.now()
          const { infos, rate } = parseResponse(ran.stdout, chunk)
          for (const n of chunk) cache[`${repo}#${n}`] = { at: now, info: infos.get(n) ?? null }
          count(now, rate?.cost ?? 1, chunk.length)
          if (rate) stats.rate = { ...rate, at: now }
        } catch (err) {
          const now = await io.now()
          for (const key of keys) cache[key] = { at: now, info: cache[key]?.info ?? null, failed: true }
          stats.lastError = { at: now, message: err instanceof Error ? err.message : String(err) }
        } finally {
          keys.forEach(k => inFlight.delete(k))
          changed = true
        }
      }
    }
    if (changed) {
      await persist(io)
      io.redraw()
    }
  }

  async function persist(io: Io) {
    const now = await io.now()
    for (const [key, e] of Object.entries(cache)) if (now - e.at > KEEP_MS) delete cache[key]
    await io.save('cache', cache)
    await io.save('stats', stats)
  }

  async function clear(io: Io) {
    await load(io)
    cache = {}
    await persist(io)
    io.redraw()
  }

  async function snapshot(io: Io) {
    await load(io)
    const now = await io.now()
    return { stats, now, cached: Object.keys(cache).length, fresh: Object.values(cache).filter(e => isFresh(e, now)).length }
  }

  return { peek, flush, clear, snapshot }
}

export type Enhancer = ReturnType<typeof createEnhancer>
