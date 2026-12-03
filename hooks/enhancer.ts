import { buildBranchQuery, buildMoreQuery, buildQuery, CAP, CHUNK, parseBranch, parseMore, parseResponse, type Info, type More, type RateLimit } from './github'

// A failed lookup is retried after this long, or the cache time if shorter.
const RETRY_MS = 60_000
// Cache entries older than this are pruned from the store.
const KEEP_MS = 24 * 60 * 60_000
// Folding and pruning run at most this often per session: each reads many keys.
const TIDY_MS = 60 * 60_000
const DAY_MS = 24 * 60 * 60_000
// A day's `pts:` keys are folded once they are this many days old: a session
// writes only today's key, and the margin covers a query that ends past midnight.
const FROZEN_DAYS = 2
// `$.store` rejects a write with this, writing nothing, when the store's lock
// stays held by another session (Claude Code 2.1.335, sessions writing at
// once). The write is tried again after each of these waits, jittered down to
// half so sessions turned away together spread out.
const LOCKED = 'Lock file is already being held'
const WAITS_MS = [10, 25, 50, 100]
// The refs a session drew that `#` suggests: the most recent this many.
const SEEN_MAX = 50

export type Entry = { at: number; info: Info | null; failed?: true }

export type Totals = { points: number; queries: number; refs: number }

/** The points report, and 0.3/0.4's whole `stats` value (kept as `legacy`). */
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
  remove: (key: string) => Promise<void>
  keys: () => Promise<string[]>
  /** Waits between tries of a store write the lock turned away. */
  sleep: (ms: number) => Promise<void>
  redraw: () => void
}

// The store is one file every session of this install shares, with no
// compare-and-set. So every key has one writer, or a value that comes out the
// same whoever writes it; no session reads a shared key, changes it and
// writes it back (docs/specs/shared-store.md):
//   ref:<owner/repo#n>  an Entry           any session; a whole lookup, the last one wins
//   pts:<date>:<sid>    Totals             session `sid` only: its running total that day
//   day:<date>          { [sid]: Totals }  folding: a union of frozen `pts:` keys
//   legacy              0.4's `stats`      migration: replaced, never added to
//   rate, error         the last seen      any session; the last one wins
//   branch:<repo>:<br>  { at, number }     any session; a whole answer, the last one wins
//   rel:<owner/repo#n>  { at, ...More }    any session; a whole answer, the last one wins
// Every key holding an `at` (ref:, branch:, rel:) is pruned after 24 h and
// emptied by `clear`; the points stay.
const refKey = (key: string) => `ref:${key}`
const branchKey = (repo: string, branch: string) => `branch:${repo}:${branch}`
const relKey = (key: string) => `rel:${key}`
const CACHED = ['ref:', 'branch:', 'rel:']
const isCached = (key: string) => CACHED.some(p => key.startsWith(p))
const ptsKey = (day: string, sid: string) => `pts:${day}:${sid}`
const dayKey = (day: string) => `day:${day}`

const emptyTotals = (): Totals => ({ points: 0, queries: 0, refs: 0 })

function addTo(t: Totals, more: Totals) {
  t.points += more.points
  t.queries += more.queries
  t.refs += more.refs
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const isTotals = (v: unknown): v is Totals =>
  isObject(v) && typeof v.points === 'number' && typeof v.queries === 'number' && typeof v.refs === 'number'

const sameTotals = (a: Totals, b: Totals) => a.points === b.points && a.queries === b.queries && a.refs === b.refs

/** A stored cache entry, or undefined for anything else. Its `info` is passed on as stored. */
const entryOf = (v: unknown): Entry | undefined => (isObject(v) && typeof v.at === 'number' ? (v as Entry) : undefined)

/** The sessions of a `day:` value, any malformed one left out. */
function sessionsOf(v: unknown): Record<string, Totals> {
  const out: Record<string, Totals> = {}
  if (isObject(v)) for (const [sid, t] of Object.entries(v)) if (isTotals(t)) out[sid] = t
  return out
}

export const dayOf = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A session's id in the store: new each time the module loads, so it never needs its own `pts:` key back. */
const newSid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12)

/**
 * All-time and per-day totals from the store's `pts:` and `day:` values and
 * `legacy`. A session's day counts once, whether it is in its `pts:` key, in
 * the `day:` map it was folded into, or in both while a fold runs.
 */
export function tally(values: Readonly<Record<string, unknown>>): { total: Totals; days: Record<string, Totals> } {
  const total = emptyTotals()
  const days: Record<string, Totals> = {}
  const sessions: Record<string, Record<string, Totals>> = {}
  for (const [key, v] of Object.entries(values)) {
    const [kind, day = '', sid = ''] = key.split(':')
    if (kind === 'day') Object.assign((sessions[day] ??= {}), sessionsOf(v))
    if (kind === 'pts' && isTotals(v)) (sessions[day] ??= {})[sid] = v
  }
  for (const [day, bySid] of Object.entries(sessions)) {
    for (const t of Object.values(bySid)) {
      addTo(total, t)
      addTo((days[day] ??= emptyTotals()), t)
    }
  }
  // 0.4 kept its all-time total apart from its days (0.3 had no days).
  const legacy = values.legacy
  if (isObject(legacy)) {
    if (isTotals(legacy.total)) addTo(total, legacy.total)
    for (const [day, t] of Object.entries(isObject(legacy.days) ? legacy.days : {}))
      if (isTotals(t)) addTo((days[day] ??= emptyTotals()), t)
  }
  return { total, days }
}

/**
 * A store write, tried again while the lock turns it away; whether it landed.
 * It never throws: a write that fails leaves its value in memory only, and is
 * recorded under `error` when that write lands.
 */
async function persist(io: Io, key: string, write: () => Promise<void>): Promise<boolean> {
  let message = ''
  for (let i = 0; i <= WAITS_MS.length; i++) {
    try {
      if (i > 0) await io.sleep((WAITS_MS[i - 1] ?? 0) * (0.5 + Math.random() / 2))
      await write()
      return true
    } catch (err) {
      message = err instanceof Error ? err.message : String(err)
      if (!message.includes(LOCKED)) break
    }
  }
  if (key !== 'error') await persist(io, 'error', async () => io.save('error', { at: await io.now(), message: `${message} (${key})` }))
  return false
}

const save = (io: Io, key: string, value: unknown) => persist(io, key, () => io.save(key, value))
const remove = (io: Io, key: string) => persist(io, key, () => io.remove(key))

/** The frozen `pts:` keys (dated before `before`), by day. */
function frozen(keys: readonly string[], before: string): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const key of keys) {
    const [kind, day = ''] = key.split(':')
    if (kind === 'pts' && day < before) out.set(day, [...(out.get(day) ?? []), key])
  }
  return out
}

/** `owner/repo#n` keys, the cache and the queue of lookups, shared by every hook; `cap` sub-issues kept per issue. */
export function createEnhancer(ttlMs: number, sid = newSid(), cap = CAP) {
  // This session's view of the store's `ref:` entries.
  let cache: Record<string, Entry> = {}
  // This session's view of `branch:` and `rel:` values, and the asks on their way.
  let branches = new Map<string, { at: number; number: number | null; failed?: true }>()
  let mores = new Map<string, { at: number } & More>()
  const asking = new Map<string, Promise<unknown>>()
  // The refs this session drew, most recent first: per session, never stored.
  let seen: string[] = []
  // Called after each lookup, so `settle` hears its keys landing.
  const waiters = new Set<() => void>()
  // This session's points today: the value of its own `pts:` key.
  let today = { day: '', totals: emptyTotals() }
  // This session's `pts:` keys the store may not hold the latest of, and
  // their totals in memory: written again at each flush until one lands.
  const owed = new Map<string, Totals>()
  let tidiedAt = -Infinity
  const queued = new Set<string>()
  const inFlight = new Set<string>()

  const isFresh = (e: Entry | undefined, now: number) =>
    e !== undefined && now - e.at < (e.failed ? Math.min(RETRY_MS, ttlMs) : ttlMs)

  /** Keeps a stored entry in memory when it is newer than the one there; whether it was. */
  function take(key: string, stored: unknown): boolean {
    const e = entryOf(stored)
    const held = cache[key]
    if (!e || (held && held.at >= e.at)) return false
    cache[key] = e
    return true
  }

  /** What is known for each key now (stale included), queueing a lookup for any not fresh. */
  async function peek(io: Io, keys: readonly string[]): Promise<Map<string, Info | null | undefined>> {
    const now = await io.now()
    const out = new Map<string, Info | null | undefined>()
    for (const key of keys) {
      // Another session may have looked it up: the store is read only when
      // memory has nothing fresh and no lookup is already on its way.
      if (!isFresh(cache[key], now) && !queued.has(key) && !inFlight.has(key)) {
        take(key, await io.load(refKey(key)))
        if (!isFresh(cache[key], now)) queued.add(key)
      }
      const entry = cache[key]
      out.set(key, entry?.info ?? (entry ? null : undefined))
    }
    return out
  }

  /** Writes the points a write failed to store, runs every queued lookup, then folds and prunes the store when an hour has passed. */
  async function flush(io: Io): Promise<void> {
    if (owed.size > 0) await pay(io)
    if (queued.size > 0) await lookUp(io)
    const now = await io.now()
    if (now - tidiedAt < TIDY_MS) return
    tidiedAt = now
    await tidy(io, now)
  }

  /** One query per repo and CHUNK numbers, for the queued keys no other session has answered meanwhile. */
  async function lookUp(io: Io) {
    const keys = [...queued]
    queued.clear()
    keys.forEach(k => inFlight.add(k))
    let changed = false
    try {
      const now = await io.now()
      const byRepo = new Map<string, number[]>()
      for (const key of keys) {
        // Read again: another session may have fetched it since it was queued.
        changed = take(key, await io.load(refKey(key))) || changed
        if (isFresh(cache[key], now)) continue
        const [repo = '', n = ''] = key.split('#')
        byRepo.set(repo, [...(byRepo.get(repo) ?? []), Number(n)])
      }
      for (const [repo, numbers] of byRepo) {
        for (let i = 0; i < numbers.length; i += CHUNK) {
          await ask(io, repo, numbers.slice(i, i + CHUNK))
          changed = true
        }
      }
    } finally {
      keys.forEach(k => inFlight.delete(k))
      for (const w of [...waiters]) w()
    }
    if (changed) io.redraw()
  }

  /** One query. Memory is updated before the store: a write that fails loses nothing the next one does not carry. */
  async function ask(io: Io, repo: string, chunk: number[]) {
    const keys = chunk.map(n => `${repo}#${n}`)
    let answer: ReturnType<typeof parseResponse>
    try {
      answer = parseResponse((await io.gh(buildQuery(repo, chunk, cap))).stdout, chunk, repo)
    } catch (err) {
      await failed(io, keys, err instanceof Error ? err.message : String(err))
      return
    }
    const now = await io.now()
    for (const n of chunk) cache[`${repo}#${n}`] = { at: now, info: answer.infos.get(n) ?? null }
    await count(io, now, answer.rate, chunk.length)
    for (const key of keys) await save(io, refKey(key), cache[key])
    if (answer.rate) await save(io, 'rate', { ...answer.rate, at: now })
  }

  /** Adds a query to this session's points today, and writes its `pts:` key: the only writer. */
  async function count(io: Io, now: number, rate: RateLimit | undefined, refs: number) {
    const day = dayOf(now)
    if (today.day !== day) today = { day, totals: emptyTotals() }
    addTo(today.totals, { points: rate?.cost ?? 1, queries: 1, refs })
    owed.set(ptsKey(day, sid), today.totals)
    await pay(io)
  }

  /**
   * Writes the owed `pts:` keys, each try with its totals in memory then. A key
   * stays owed when its write fails, or when its totals grew meanwhile.
   */
  async function pay(io: Io) {
    for (const [key, t] of owed) {
      let sent = { ...t }
      if ((await persist(io, key, () => io.save(key, (sent = { ...t })))) && sameTotals(sent, t)) owed.delete(key)
    }
  }

  /** One ask per name at a time: callers meanwhile share it. */
  function once<T>(name: string, run: () => Promise<T>): Promise<T> {
    const held = asking.get(name)
    if (held) return held as Promise<T>
    const p = run().finally(() => asking.delete(name))
    asking.set(name, p)
    return p
  }

  /**
   * The number of `branch`'s open PR in `repo`, null for none, undefined when
   * it could not be asked: from memory, else another session's answer in the
   * store, else one query (retried after RETRY_MS when it fails).
   */
  async function branchPr(io: Io, repo: string, branch: string): Promise<number | null | undefined> {
    const key = branchKey(repo, branch)
    const now = await io.now()
    const held = branches.get(key)
    if (held && now - held.at < (held.failed ? Math.min(RETRY_MS, ttlMs) : ttlMs)) return held.failed ? undefined : held.number
    const stored = await io.load(key)
    if (isObject(stored) && typeof stored.at === 'number' && (typeof stored.number === 'number' || stored.number === null) && now - stored.at < ttlMs) {
      branches.set(key, { at: stored.at, number: stored.number })
      return stored.number
    }
    return once(key, async () => {
      try {
        const { number, rate } = parseBranch((await io.gh(buildBranchQuery(repo, branch))).stdout)
        const at = await io.now()
        branches.set(key, { at, number })
        await count(io, at, rate, 0)
        await save(io, key, { at, number })
        if (rate) await save(io, 'rate', { ...rate, at })
        return number
      } catch (err) {
        const at = await io.now()
        branches.set(key, { at, number: null, failed: true })
        await save(io, 'error', { at, message: err instanceof Error ? err.message : String(err) })
        return undefined
      }
    })
  }

  /**
   * An issue's sub-issues and blockers past the cap (`#N/`): 50 and 20 each,
   * from memory, the store, or one query for it alone.
   */
  async function more(io: Io, ref: string): Promise<More | undefined> {
    const key = relKey(ref)
    const now = await io.now()
    const held = mores.get(key)
    if (held && now - held.at < ttlMs) return held
    const stored = await io.load(key)
    if (isObject(stored) && typeof stored.at === 'number' && Array.isArray(stored.subIssues) && now - stored.at < ttlMs) {
      const e = stored as { at: number } & More
      mores.set(key, e)
      return e
    }
    const [repo = '', n = ''] = ref.split('#')
    return once(key, async () => {
      try {
        const answer = parseMore((await io.gh(buildMoreQuery(repo, Number(n)))).stdout)
        const at = await io.now()
        await count(io, at, answer.rate, 1)
        if (answer.rate) await save(io, 'rate', { ...answer.rate, at })
        if (!answer.more) return undefined
        const e = { at, ...answer.more }
        mores.set(key, e)
        await save(io, key, e)
        return answer.more
      } catch (err) {
        await save(io, 'error', { at: await io.now(), message: err instanceof Error ? err.message : String(err) })
        return undefined
      }
    })
  }

  /** Records the refs this session drew, in their order, ahead of those drawn before. */
  function saw(keys: readonly string[]) {
    const now = [...new Set(keys)]
    seen = [...now, ...seen.filter(k => !now.includes(k))].slice(0, SEEN_MAX)
  }

  /** The refs this session drew, most recent first. */
  const recent = (): string[] => [...seen]

  /**
   * What is known of `keys` once their lookup has landed (they join the next
   * batched one), or once `until` settles, whichever comes first.
   */
  async function settle(io: Io, keys: readonly string[], until: Promise<unknown>) {
    await peek(io, keys)
    let check = () => {}
    const landed = new Promise<void>(resolve => {
      check = () => {
        if (keys.some(k => queued.has(k) || inFlight.has(k))) return
        waiters.delete(check)
        resolve()
      }
      waiters.add(check)
      check()
    })
    await Promise.race([landed, until])
    waiters.delete(check)
    return peek(io, keys)
  }

  /** Marks a failed lookup, so it is retried after RETRY_MS, unless another session holds a good answer. */
  async function failed(io: Io, keys: readonly string[], message: string) {
    const now = await io.now()
    for (const key of keys) {
      const stored = await io.load(refKey(key))
      take(key, stored)
      const held = entryOf(stored)
      // A failure never hides a good answer that is still fresh.
      if (held && !held.failed && isFresh(held, now)) continue
      cache[key] = { at: now, info: cache[key]?.info ?? null, failed: true }
      await save(io, refKey(key), cache[key])
    }
    await save(io, 'error', { at: now, message })
  }

  /** Folds the frozen `pts:` keys into `day:` maps, and prunes cache entries older than KEEP_MS. */
  async function tidy(io: Io, now: number) {
    const keys = await io.keys()
    for (const [day, pts] of frozen(keys, dayOf(now - FROZEN_DAYS * DAY_MS))) {
      // In this order (the keys, then the map, write, then delete), a key another
      // session already folded and deleted is always in the map read after it,
      // and two sessions folding one day write the same union. A map write that
      // fails deletes nothing: the next tidy folds the day again.
      const read: Record<string, Totals> = {}
      for (const key of pts) {
        const v = await io.load(key)
        if (isTotals(v)) read[key.split(':')[2] ?? ''] = v
      }
      const held = sessionsOf(await io.load(dayKey(day)))
      if (Object.keys(read).length > 0 && !(await save(io, dayKey(day), { ...held, ...read }))) continue
      for (const key of pts) await remove(io, key)
    }
    // A race can delete an entry another session just wrote: one extra lookup.
    for (const key of keys) {
      if (!isCached(key)) continue
      const e = entryOf(await io.load(key))
      if (!e || now - e.at > KEEP_MS) await remove(io, key)
    }
    for (const [key, e] of Object.entries(cache)) if (now - e.at > KEEP_MS) delete cache[key]
  }

  /** Empties the cache, every session's: each `ref:`, `branch:` and `rel:` key, and nothing else. */
  async function clear(io: Io) {
    for (const key of await io.keys()) if (isCached(key)) await remove(io, key)
    cache = {}
    branches = new Map()
    mores = new Map()
    io.redraw()
  }

  /**
   * Moves a 0.3/0.4 store (`stats`, `cache`) to this layout. A 0.4 session
   * still running writes both again until it reloads, so this runs at every
   * start: `legacy` is replaced, never added to, and nothing counts twice.
   * `stats` and `cache` are deleted only once all they hold is written.
   */
  async function migrate(io: Io) {
    const stats = await io.load('stats')
    if (stats !== undefined && (await save(io, 'legacy', stats))) await remove(io, 'stats')
    const old = await io.load('cache')
    if (old === undefined) return
    let isCopied = true
    for (const [key, v] of Object.entries(isObject(old) ? old : {})) {
      const e = entryOf(v)
      const held = entryOf(await io.load(refKey(key)))
      if (e && (!held || held.at < e.at)) isCopied = (await save(io, refKey(key), e)) && isCopied
    }
    if (isCopied) await remove(io, 'cache')
  }

  /** Every session's points, the store's cache, and the last rate limit and error any session saw. */
  async function snapshot(io: Io) {
    const now = await io.now()
    const keys = await io.keys()
    // `pts:` keys before `day:` maps, the order a fold writes them in, so a
    // fold running meanwhile loses no session from the sum.
    const values: Record<string, unknown> = {}
    for (const key of [...keys.filter(k => k.startsWith('pts:')), ...keys.filter(k => k.startsWith('day:')), 'legacy'])
      values[key] = await io.load(key)
    const legacy = isObject(values.legacy) ? (values.legacy as Partial<Stats>) : {}
    const rate = await io.load('rate')
    const error = await io.load('error')
    const stats: Stats = {
      ...tally(values),
      rate: isObject(rate) ? (rate as Stats['rate']) : legacy.rate,
      lastError: isObject(error) ? (error as Stats['lastError']) : legacy.lastError,
    }
    let cached = 0
    let fresh = 0
    for (const key of keys) {
      if (!key.startsWith('ref:')) continue
      const e = entryOf(await io.load(key))
      if (!e) continue
      cached++
      if (isFresh(e, now)) fresh++
    }
    return { stats, now, cached, fresh }
  }

  return { peek, flush, clear, snapshot, migrate, saw, recent, settle, branchPr, more }
}

export type Enhancer = ReturnType<typeof createEnhancer>
