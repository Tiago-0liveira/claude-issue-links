import { expect, test } from 'claude-code/testing'
import { createEnhancer, dayOf, tally, type Io } from './enhancer'

const NOW = Date.parse('2026-12-02T10:00:00')
const DAY = 86_400_000
const TTL = 5 * 60_000

const copy = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)))

type Op = 'set' | 'delete'

/** What `$.store` rejects a write with, writing nothing, while another session holds its lock (Claude Code 2.1.335). */
const locked = (op: Op) => new Error(`$.store.${op} failed: Lock file is already being held`)

/**
 * One session's reach: its own clock, gh and counters, over a store map that
 * other sessions may share, as every session shares the store file. `wait`
 * runs inside each store call, so sessions' calls can be interleaved.
 * `refuse` answers each write try with the error the store rejects it with,
 * if any; `tries` lists the key of every write tried, `sleeps` every wait.
 */
function fakeIo(
  answer: (query: string) => string | Error | Promise<string | Error>,
  store = new Map<string, unknown>(),
  wait: () => Promise<void> = async () => {},
) {
  const io = {
    time: NOW,
    queries: [] as string[],
    redraws: 0,
    calls: 0,
    store,
    tries: [] as string[],
    sleeps: [] as number[],
    refuse: (_op: Op, _key: string): Error | undefined => undefined,
    now: async () => io.time,
    gh: async (query: string) => {
      io.queries.push(query)
      const a = await answer(query)
      if (a instanceof Error) throw a
      return { exitCode: 0, stdout: a, stderr: '' }
    },
    load: async (k: string) => {
      io.calls++
      await wait()
      return copy(store.get(k))
    },
    save: async (k: string, v: unknown) => {
      io.calls++
      io.tries.push(k)
      const c = copy(v)
      await wait()
      const no = io.refuse('set', k)
      if (no) throw no
      store.set(k, c)
    },
    remove: async (k: string) => {
      io.calls++
      io.tries.push(k)
      await wait()
      const no = io.refuse('delete', k)
      if (no) throw no
      store.delete(k)
    },
    keys: async () => {
      io.calls++
      await wait()
      return [...store.keys()]
    },
    sleep: async (ms: number) => void io.sleeps.push(ms),
    redraw: () => void io.redraws++,
  }
  return io satisfies Io
}

const reply = (cost: number) => (query: string) =>
  JSON.stringify({
    data: {
      rateLimit: { cost, remaining: 4000, limit: 5000, resetAt: '2026-12-02T11:00:00Z' },
      repository: Object.fromEntries(
        [...query.matchAll(/n(\d+): issueOrPullRequest/g)].map(([, n]) => [
          `n${n}`,
          { __typename: 'PullRequest', title: `PR ${n}`, state: 'OPEN', author: { login: 'u' } },
        ]),
      ),
    },
  })

/** Lets every pending promise chain run on until it waits on something outside. */
const settle = async () => {
  for (let i = 0; i < 50; i++) await null
}

/** Numbers in [0, 1) from a seed, the same each run (MINSTD: exact in doubles). */
const random = (seed: number) => {
  let s = seed
  return () => (s = (s * 48271) % 2147483647) / 2147483647
}

/** A store wait that yields a varying number of turns, so two sessions' calls interleave. */
const jitter = (seed: number) => {
  const next = random(seed)
  return async () => {
    for (let i = Math.floor(next() * 4); i > 0; i--) await null
  }
}

/**
 * Runs sessions' store calls one at a time, step by step: each session waits
 * at every call until `pick` chooses it among those waiting.
 */
function lockstep(pick: (waiting: number) => number) {
  const waiting: (() => void)[] = []
  const wait = () => new Promise<void>(go => void waiting.push(go))
  async function run(...sessions: Promise<unknown>[]) {
    let done = 0
    const all = Promise.all(sessions.map(s => s.finally(() => void done++)))
    for (let steps = 0; done < sessions.length; steps++) {
      if (steps > 10_000) throw new Error('lockstep: stuck')
      // Every session still running reaches its next store call first.
      for (let i = 0; i < 50 && waiting.length < sessions.length - done; i++) await null
      if (waiting.length > 0) waiting.splice(pick(waiting.length), 1)[0]?.()
      await null
    }
    await all
  }
  return { wait, run }
}

const totals = (points: number, queries: number, refs: number) => ({ points, queries, refs })

// --- One session, as in 0.4 ---

test('one query for every queued number; cached until the cache time passes', async () => {
  const io = fakeIo(reply(1))
  const enh = createEnhancer(TTL, 'a')

  expect((await enh.peek(io, ['o/r#1', 'o/r#2'])).get('o/r#1')).toBeUndefined()
  await enh.peek(io, ['o/r#2', 'o/r#3'])
  await enh.flush(io)
  expect(io.queries).toHaveLength(1)
  expect(io.redraws).toBe(1)
  expect((await enh.peek(io, ['o/r#3'])).get('o/r#3')?.title).toBe('PR 3')

  io.time += 4 * 60_000
  await enh.peek(io, ['o/r#1', 'o/r#2', 'o/r#3'])
  await enh.flush(io)
  expect(io.queries).toHaveLength(1)

  io.time += 2 * 60_000
  await enh.peek(io, ['o/r#1'])
  await enh.flush(io)
  expect(io.queries).toHaveLength(2)
})

test('points are counted per day and in all; the cache survives a new enhancer', async () => {
  const io = fakeIo(reply(2))
  const enh = createEnhancer(60_000, 'a')
  await enh.peek(io, ['o/r#1', 'a/b#9'])
  await enh.flush(io)
  const { stats } = await enh.snapshot(io)
  expect(stats.total).toEqual(totals(4, 2, 2))
  expect(stats.days[dayOf(NOW)]).toEqual(totals(4, 2, 2))
  expect(stats.rate?.remaining).toBe(4000)

  const again = createEnhancer(60_000, 'b')
  expect((await again.peek(io, ['a/b#9'])).get('a/b#9')?.title).toBe('PR 9')
  await again.flush(io)
  expect(io.queries).toHaveLength(2)
})

test('a failed lookup is kept as failed, reported, and retried after a minute', async () => {
  let fail = true
  const io = fakeIo(q => (fail ? new Error('gh: not logged in') : reply(1)(q)))
  const enh = createEnhancer(10 * 60_000, 'a')
  await enh.peek(io, ['o/r#1'])
  await enh.flush(io)
  expect((await enh.snapshot(io)).stats.lastError?.message).toBe('gh: not logged in')
  expect(io.store.get('ref:o/r#1')).toMatchObject({ failed: true })

  await enh.peek(io, ['o/r#1'])
  await enh.flush(io)
  expect(io.queries).toHaveLength(1)

  fail = false
  io.time += 61_000
  await enh.peek(io, ['o/r#1'])
  await enh.flush(io)
  expect(io.queries).toHaveLength(2)
  expect((await enh.peek(io, ['o/r#1'])).get('o/r#1')?.title).toBe('PR 1')
})

// --- 1. No paying twice ---

test('1: a ref one session looked up is drawn in another with no gh call', async () => {
  const store = new Map<string, unknown>()
  const a = fakeIo(reply(1), store)
  const b = fakeIo(reply(1), store)
  const A = createEnhancer(TTL, 'a')
  const B = createEnhancer(TTL, 'b')
  await A.peek(a, ['o/r#1'])
  await A.flush(a)

  b.time += 4 * 60_000
  expect((await B.peek(b, ['o/r#1'])).get('o/r#1')?.title).toBe('PR 1')
  await B.flush(b)
  expect(b.queries).toHaveLength(0)
  expect(a.queries).toHaveLength(1)

  // Past the cache time, B asks again.
  b.time += 2 * 60_000
  await B.peek(b, ['o/r#1'])
  await B.flush(b)
  expect(b.queries).toHaveLength(1)
})

test('1: two sessions that queued one ref ask once: the later flush reads the answer first', async () => {
  const store = new Map<string, unknown>()
  const a = fakeIo(reply(1), store)
  const b = fakeIo(reply(1), store)
  const A = createEnhancer(TTL, 'a')
  const B = createEnhancer(TTL, 'b')
  await A.peek(a, ['o/r#1', 'o/r#2'])
  await B.peek(b, ['o/r#2', 'o/r#3'])
  await A.flush(a)
  await B.flush(b)
  expect(a.queries).toHaveLength(1)
  // B asks for #3 alone: #2 came from A's answer.
  expect(b.queries).toHaveLength(1)
  expect(b.queries[0]).toContain('n3:')
  expect(b.queries[0]).not.toContain('n2:')
  expect((await B.peek(b, ['o/r#2'])).get('o/r#2')?.title).toBe('PR 2')
  expect(b.redraws).toBe(1)
})

// --- 2. No lost points ---

test('2: two sessions finishing lookups at the same time leave exactly the sum', async () => {
  const store = new Map<string, unknown>()
  const a = fakeIo(reply(2), store, jitter(1))
  const b = fakeIo(reply(3), store, jitter(2))
  const A = createEnhancer(TTL, 'a')
  const B = createEnhancer(TTL, 'b')
  for (let i = 0; i < 30; i++) {
    await Promise.all([A.peek(a, [`o/r#${i}`]), B.peek(b, [`x/y#${i}`])])
    await Promise.all([A.flush(a), B.flush(b)])
  }
  expect(a.queries).toHaveLength(30)
  expect(b.queries).toHaveLength(30)
  const { stats } = await createEnhancer(TTL, 'c').snapshot(fakeIo(reply(0), store))
  expect(stats.total).toEqual(totals(30 * 2 + 30 * 3, 60, 60))
  expect(stats.days[dayOf(NOW)]).toEqual(totals(150, 60, 60))
})

// --- 3. No lost cache entries ---

test("3: a session's lookups and tidying keep the entries another session wrote", async () => {
  const store = new Map<string, unknown>()
  const a = fakeIo(reply(1), store)
  const b = fakeIo(reply(1), store)
  const A = createEnhancer(TTL, 'a')
  const B = createEnhancer(TTL, 'b')
  await A.peek(a, ['o/r#1', 'o/r#2'])
  await A.flush(a)
  await B.peek(b, ['o/r#3'])
  await B.flush(b)
  await A.peek(a, ['o/r#4'])
  await A.flush(a)
  expect([...store.keys()].filter(k => k.startsWith('ref:')).sort()).toEqual(['ref:o/r#1', 'ref:o/r#2', 'ref:o/r#3', 'ref:o/r#4'])
})

test('3: a failed lookup never replaces a fresh good entry another session wrote', async () => {
  const store = new Map<string, unknown>()
  const a = fakeIo(reply(1), store)
  let fail: (e: Error) => void = () => {}
  const b = fakeIo(() => new Promise<Error>(r => (fail = r)), store)
  const A = createEnhancer(TTL, 'a')
  const B = createEnhancer(TTL, 'b')
  await A.peek(a, ['o/r#1'])
  await B.peek(b, ['o/r#1'])

  // B has asked GitHub when A's answer lands; then B's lookup fails.
  const flushing = B.flush(b)
  await settle()
  expect(b.queries).toHaveLength(1)
  await A.flush(a)
  fail(new Error('gh: timed out'))
  await flushing

  expect(store.get('ref:o/r#1')).toEqual({ at: NOW, info: expect.objectContaining({ title: 'PR 1' }) })
  expect((await B.peek(b, ['o/r#1'])).get('o/r#1')?.title).toBe('PR 1')
  expect((await B.snapshot(b)).stats.lastError?.message).toBe('gh: timed out')
})

test('3: pruning removes only entries older than 24 h, at most once an hour', async () => {
  const entry = (at: number) => ({ at, info: null })
  const store = new Map<string, unknown>([
    ['ref:o/r#1', entry(NOW - 25 * 60 * 60_000)],
    ['ref:o/r#2', entry(NOW - 22 * 60 * 60_000)],
  ])
  const b = fakeIo(reply(1), store)
  const B = createEnhancer(TTL, 'b')
  await B.flush(b)
  expect(store.has('ref:o/r#1')).toBe(false)
  expect(store.has('ref:o/r#2')).toBe(true)

  store.set('ref:o/r#3', entry(NOW - 30 * 60 * 60_000))
  b.time += 30 * 60_000
  await B.flush(b)
  expect(store.has('ref:o/r#3')).toBe(true)
  b.time += 31 * 60_000
  await B.flush(b)
  expect(store.has('ref:o/r#3')).toBe(false)
  expect(store.has('ref:o/r#2')).toBe(true)
})

// --- 4. Migration keeps totals ---

const OLD_STATS = {
  total: totals(12, 10, 40),
  days: { '2026-12-01': totals(9, 7, 31), '2026-12-02': totals(3, 3, 9) },
  rate: { cost: 1, remaining: 4100, limit: 5000, resetAt: '2026-12-02T10:30:00Z', at: NOW - 60_000 },
}
const info = (title: string) => ({ kind: 'pr', state: 'open', title, author: 'u', labels: [] })

test('4: a 0.4 store migrates with the same totals; migrating again after 0.4 writes stats counts nothing twice', async () => {
  const store = new Map<string, unknown>([
    ['cache', { 'o/r#1': { at: NOW - 60_000, info: info('one') }, 'o/r#2': { at: NOW - 120_000, info: info('old two') } }],
    ['stats', OLD_STATS],
    ['ref:o/r#2', { at: NOW - 30_000, info: info('new two') }],
  ])
  const a = fakeIo(reply(2), store)
  const A = createEnhancer(TTL, 'a')
  await A.migrate(a)

  expect(store.has('stats')).toBe(false)
  expect(store.has('cache')).toBe(false)
  expect(store.get('legacy')).toEqual(OLD_STATS)
  expect(store.get('ref:o/r#1')).toEqual({ at: NOW - 60_000, info: info('one') })
  expect(store.get('ref:o/r#2')).toEqual({ at: NOW - 30_000, info: info('new two') })
  let { stats } = await A.snapshot(a)
  expect(stats.total).toEqual(OLD_STATS.total)
  expect(stats.days).toEqual(OLD_STATS.days)
  expect(stats.rate?.remaining).toBe(4100)

  // This session counts on; a 0.4 session still running writes its whole view back.
  await A.peek(a, ['o/r#9'])
  await A.flush(a)
  store.set('stats', { ...OLD_STATS, total: totals(15, 11, 41), days: { ...OLD_STATS.days, '2026-12-02': totals(6, 4, 10) } })
  store.set('cache', { 'o/r#5': { at: NOW, info: info('five') } })
  await createEnhancer(TTL, 'b').migrate(a)
  ;({ stats } = await A.snapshot(a))
  expect(stats.total).toEqual(totals(15 + 2, 11 + 1, 41 + 1))
  expect(stats.days['2026-12-02']).toEqual(totals(6 + 2, 4 + 1, 10 + 1))
  expect(stats.days['2026-12-01']).toEqual(totals(9, 7, 31))
  expect(store.get('ref:o/r#5')).toEqual({ at: NOW, info: info('five') })

  await createEnhancer(TTL, 'c').migrate(a)
  expect((await A.snapshot(a)).stats.total).toEqual(totals(17, 12, 42))
})

// --- 5. Folding keeps totals ---

// A store to fold at FOLD_AT (2026-12-05: days before 12-03 are frozen), and its all-time total.
const FOLD_AT = NOW + 3 * DAY
const FOLD_SEED: [string, unknown][] = [
  ['legacy', { total: totals(100, 50, 200), days: { '2026-12-01': totals(4, 2, 8) } }],
  ['day:2026-12-01', { z: totals(7, 7, 7) }],
  ['pts:2026-12-01:a', totals(5, 2, 10)],
  ['pts:2026-12-01:b', totals(3, 1, 4)],
  ['pts:2026-12-02:c', totals(2, 1, 1)],
  ['pts:2026-12-03:d', totals(1, 1, 1)],
  ['pts:2026-12-05:e', totals(1, 1, 1)],
]
const FOLD_WHOLE = totals(100 + 7 + 5 + 3 + 2 + 1 + 1, 50 + 7 + 2 + 1 + 1 + 1 + 1, 200 + 7 + 10 + 4 + 1 + 1 + 1)

/** The fold store's totals are still all there: all time, and per frozen day. */
async function checkFold(store: Map<string, unknown>) {
  const io = fakeIo(reply(0), store)
  io.time = FOLD_AT
  const { stats } = await createEnhancer(TTL, 'x').snapshot(io)
  expect(stats.total).toEqual(FOLD_WHOLE)
  expect(stats.days['2026-12-01']).toEqual(totals(4 + 7 + 5 + 3, 2 + 7 + 2 + 1, 8 + 7 + 10 + 4))
  expect(stats.days['2026-12-02']).toEqual(totals(2, 1, 1))
}

/** Session A always first, B always first, then pseudo-random orders. */
function foldOrders(): ((n: number) => number)[] {
  const orders: ((n: number) => number)[] = [() => 0, n => n - 1]
  for (let seedNo = 1; seedNo <= 60; seedNo++) {
    const next = random(seedNo)
    orders.push(n => Math.floor(next() * n))
  }
  return orders
}

test('5: folding keeps the all-time total, also when two sessions fold the same days interleaved step by step', async () => {
  await checkFold(new Map(FOLD_SEED))
  for (const pick of foldOrders()) {
    const store = new Map(FOLD_SEED)
    const steps = lockstep(pick)
    const a = fakeIo(reply(0), store, steps.wait)
    const b = fakeIo(reply(0), store, steps.wait)
    a.time = b.time = FOLD_AT
    await steps.run(createEnhancer(TTL, 'A').flush(a), createEnhancer(TTL, 'B').flush(b))

    await checkFold(store)
    expect([...store.keys()].filter(k => k.startsWith('pts:')).sort()).toEqual(['pts:2026-12-03:d', 'pts:2026-12-05:e'])
    expect(store.get('day:2026-12-01')).toEqual({ z: totals(7, 7, 7), a: totals(5, 2, 10), b: totals(3, 1, 4) })
    expect(store.get('day:2026-12-02')).toEqual({ c: totals(2, 1, 1) })
  }
})

test('a session is counted once when it is in both a pts: key and its day: map', () => {
  const t = tally({
    'pts:2026-12-01:a': totals(5, 2, 10),
    'day:2026-12-01': { a: totals(5, 2, 10), b: totals(1, 1, 1) },
    legacy: { total: totals(3, 3, 3), days: {} },
  })
  expect(t.total).toEqual(totals(9, 6, 14))
  expect(t.days['2026-12-01']).toEqual(totals(6, 3, 11))
})

// --- 6. clear ---

test('6: clear empties the cache for every session and keeps the points', async () => {
  const store = new Map<string, unknown>([['legacy', { total: totals(10, 10, 10), days: {} }]])
  const a = fakeIo(reply(1), store)
  const b = fakeIo(reply(2), store)
  const A = createEnhancer(TTL, 'a')
  const B = createEnhancer(TTL, 'b')
  await A.peek(a, ['o/r#1'])
  await A.flush(a)
  await B.peek(b, ['o/r#2'])
  await B.flush(b)
  const before = (await A.snapshot(a)).stats.total
  expect(before).toEqual(totals(13, 12, 12))

  await A.clear(a)
  expect([...store.keys()].filter(k => k.startsWith('ref:'))).toEqual([])
  const after = await A.snapshot(a)
  expect(after.stats.total).toEqual(before)
  expect(after.cached).toBe(0)
  expect(a.redraws).toBe(2)

  expect((await A.peek(a, ['o/r#1'])).get('o/r#1')).toBeUndefined()
  await A.flush(a)
  expect(a.queries).toHaveLength(2)
})

// --- 7. Drawing stays fast ---

test('7: a session whose refs are all fresh in memory makes no store calls while drawing', async () => {
  const io = fakeIo(reply(1))
  const A = createEnhancer(TTL, 'a')
  await A.peek(io, ['o/r#1', 'o/r#2'])
  await A.flush(io)

  io.calls = 0
  for (let i = 0; i < 5; i++) expect((await A.peek(io, ['o/r#1', 'o/r#2'])).get('o/r#2')?.title).toBe('PR 2')
  expect(io.calls).toBe(0)

  // Stale in memory: one read each, then none while its lookup is queued.
  io.time += TTL
  await A.peek(io, ['o/r#1', 'o/r#2'])
  expect(io.calls).toBe(2)
  await A.peek(io, ['o/r#1', 'o/r#2'])
  expect(io.calls).toBe(2)
})

// --- A busy store: write tries the lock turns away, and writes that fail ---

/** Turns about half the write tries away with the lock error, never more than 3 in a row: a later try lands. */
const busy = (seed: number) => {
  const next = random(seed)
  let inRow = 0
  return (op: Op) => {
    if (inRow < 3 && next() < 0.5) {
      inRow++
      return locked(op)
    }
    inRow = 0
    return undefined
  }
}

const messageOf = (v: unknown) => String((v as { message?: unknown } | undefined)?.message)

test('a write the lock turns away is tried again: two busy sessions keep the exact sum and every entry', async () => {
  const store = new Map<string, unknown>()
  const a = fakeIo(reply(2), store, jitter(1))
  const b = fakeIo(reply(3), store, jitter(2))
  a.refuse = busy(3)
  b.refuse = busy(4)
  const A = createEnhancer(TTL, 'a')
  const B = createEnhancer(TTL, 'b')
  for (let i = 0; i < 30; i++) {
    await Promise.all([A.peek(a, [`o/r#${i}`]), B.peek(b, [`x/y#${i}`])])
    await Promise.all([A.flush(a), B.flush(b)])
  }
  // Many tries were turned away; each wait before the next was short.
  expect(a.sleeps.length + b.sleeps.length).toBeGreaterThan(30)
  expect(Math.max(...a.sleeps, ...b.sleeps)).toBeLessThanOrEqual(100)
  const { stats } = await createEnhancer(TTL, 'c').snapshot(fakeIo(reply(0), store))
  expect(stats.total).toEqual(totals(30 * 2 + 30 * 3, 60, 60))
  expect([...store.keys()].filter(k => k.startsWith('ref:'))).toHaveLength(60)
  expect(store.has('error')).toBe(false)
})

test('a write that fails otherwise is not tried again, and throws out of nothing: the answer stays in memory, the error is recorded', async () => {
  const io = fakeIo(reply(1))
  io.refuse = (op, key) => (key.startsWith('ref:') || key === 'rate' ? new Error(`$.store.${op} failed: the store is over 4 MiB`) : undefined)
  const A = createEnhancer(TTL, 'a')
  await A.peek(io, ['o/r#1', 'o/r#2'])
  await A.flush(io)
  expect(io.sleeps).toEqual([])
  expect(io.store.has('ref:o/r#1')).toBe(false)
  expect(io.redraws).toBe(1)
  expect((await A.peek(io, ['o/r#1', 'o/r#2'])).get('o/r#2')?.title).toBe('PR 2')
  await A.flush(io)
  expect(io.queries).toHaveLength(1)
  const { stats } = await A.snapshot(io)
  expect(stats.total).toEqual(totals(1, 1, 2))
  expect(stats.lastError?.message).toContain('the store is over 4 MiB')
})

test('a lock held past every try: five tries with short jittered waits, then the points wait in memory for the next flush', async () => {
  const io = fakeIo(reply(2))
  let isHeld = true
  io.refuse = (op, key) => (isHeld && key !== 'error' ? locked(op) : undefined)
  const A = createEnhancer(TTL, 'a')
  const pts = `pts:${dayOf(NOW)}:a`
  await A.peek(io, ['o/r#1'])
  await A.flush(io)
  expect(io.tries.filter(k => k === pts)).toHaveLength(5)
  // The points are written first: four waits between their five tries, each about twice the last, jittered down to half.
  const bounds = [[5, 10], [12.5, 25], [25, 50], [50, 100]]
  bounds.forEach(([lo = 0, hi = 0], i) => {
    expect(io.sleeps[i]).toBeGreaterThanOrEqual(lo)
    expect(io.sleeps[i]).toBeLessThanOrEqual(hi)
  })
  expect(io.store.has(pts)).toBe(false)
  expect(messageOf(io.store.get('error'))).toContain('Lock file is already being held')
  expect((await A.peek(io, ['o/r#1'])).get('o/r#1')?.title).toBe('PR 1')

  // The lock is free again: the next flush writes the points, with no query; later flushes write nothing more.
  isHeld = false
  await A.flush(io)
  expect(io.store.get(pts)).toEqual(totals(2, 1, 1))
  expect(io.queries).toHaveLength(1)
  const tried = io.tries.length
  await A.flush(io)
  expect(io.tries).toHaveLength(tried)
})

test("5: a fold whose day: write fails deletes none of that day's pts: keys; the next tidy folds them", async () => {
  const store = new Map(FOLD_SEED)
  const io = fakeIo(reply(0), store)
  io.time = FOLD_AT
  io.refuse = (op, key) => (key === 'day:2026-12-01' ? locked(op) : undefined)
  const A = createEnhancer(TTL, 'A')
  await A.flush(io)
  expect([...store.keys()].filter(k => k.startsWith('pts:')).sort()).toEqual(['pts:2026-12-01:a', 'pts:2026-12-01:b', 'pts:2026-12-03:d', 'pts:2026-12-05:e'])
  expect(store.get('day:2026-12-01')).toEqual({ z: totals(7, 7, 7) })
  expect(store.get('day:2026-12-02')).toEqual({ c: totals(2, 1, 1) })
  await checkFold(store)

  io.refuse = () => undefined
  io.time += 61 * 60_000
  await A.flush(io)
  expect([...store.keys()].filter(k => k.startsWith('pts:')).sort()).toEqual(['pts:2026-12-03:d', 'pts:2026-12-05:e'])
  expect(store.get('day:2026-12-01')).toEqual({ z: totals(7, 7, 7), a: totals(5, 2, 10), b: totals(3, 1, 4) })
  await checkFold(store)
})

test('5: folding keeps the all-time total while writes are turned away or fail, two sessions interleaved step by step', async () => {
  for (const [n, pick] of foldOrders().entries()) {
    const store = new Map(FOLD_SEED)
    const steps = lockstep(pick)
    const a = fakeIo(reply(0), store, steps.wait)
    const b = fakeIo(reply(0), store, steps.wait)
    a.time = b.time = FOLD_AT
    // Odd orders: the lock turns tries away, and each write lands in the end.
    // Even orders: about a third of the writes fail for good.
    const isBusy = n % 2 === 1
    const failing = (seed: number) => {
      const next = random(seed)
      return (op: Op) => (next() < 0.3 ? new Error(`$.store.${op} failed: disk I/O error`) : undefined)
    }
    a.refuse = isBusy ? busy(100 + n) : failing(100 + n)
    b.refuse = isBusy ? busy(200 + n) : failing(200 + n)
    await steps.run(createEnhancer(TTL, 'A').flush(a), createEnhancer(TTL, 'B').flush(b))

    await checkFold(store)
    if (!isBusy) continue
    expect([...store.keys()].filter(k => k.startsWith('pts:')).sort()).toEqual(['pts:2026-12-03:d', 'pts:2026-12-05:e'])
    expect(store.get('day:2026-12-01')).toEqual({ z: totals(7, 7, 7), a: totals(5, 2, 10), b: totals(3, 1, 4) })
  }
})

test('4: migration keeps stats while legacy cannot be written, and cache while a copy fails; the next start finishes it', async () => {
  const store = new Map<string, unknown>([
    ['cache', { 'o/r#1': { at: NOW - 60_000, info: info('one') }, 'o/r#2': { at: NOW - 120_000, info: info('two') } }],
    ['stats', OLD_STATS],
  ])
  const a = fakeIo(reply(2), store)
  a.refuse = (op, key) => (key === 'legacy' || key === 'ref:o/r#2' ? locked(op) : undefined)
  await createEnhancer(TTL, 'a').migrate(a)
  expect(store.get('stats')).toEqual(OLD_STATS)
  expect(store.has('legacy')).toBe(false)
  expect(store.has('cache')).toBe(true)
  expect(store.get('ref:o/r#1')).toEqual({ at: NOW - 60_000, info: info('one') })

  a.refuse = () => undefined
  await createEnhancer(TTL, 'b').migrate(a)
  expect(store.has('stats')).toBe(false)
  expect(store.has('cache')).toBe(false)
  expect(store.get('ref:o/r#2')).toEqual({ at: NOW - 120_000, info: info('two') })
  expect((await createEnhancer(TTL, 'c').snapshot(a)).stats.total).toEqual(OLD_STATS.total)
})

test('6: clear carries on past a delete that fails, and keeps the points', async () => {
  const entry = { at: NOW, info: null }
  const store = new Map<string, unknown>([
    ['legacy', { total: totals(10, 10, 10), days: {} }],
    ['ref:o/r#1', entry],
    ['ref:o/r#2', entry],
    ['ref:o/r#3', entry],
  ])
  const io = fakeIo(reply(1), store)
  io.refuse = (op, key) => (key === 'ref:o/r#2' ? locked(op) : undefined)
  const A = createEnhancer(TTL, 'a')
  await A.clear(io)
  expect([...store.keys()].filter(k => k.startsWith('ref:'))).toEqual(['ref:o/r#2'])
  expect(messageOf(store.get('error'))).toContain('ref:o/r#2')
  expect(io.redraws).toBe(1)
  expect((await A.snapshot(io)).stats.total).toEqual(totals(10, 10, 10))
})

// --- 0.6: relations ---

/** An answer to the branch PR and #N/ queries, with the points they cost. */
const extra = (cost: number) => (query: string) => {
  const rateLimit = { cost, remaining: 4000, limit: 5000, resetAt: '2026-12-02T11:00:00Z' }
  if (query.includes('associatedPullRequests')) return JSON.stringify({ data: { rateLimit, repository: { ref: { associatedPullRequests: { nodes: [{ number: 52 }] } } } } })
  if (query.includes('subIssues(first: 50)')) {
    const node = (n: number) => ({ number: n, title: `Sub ${n}`, state: 'OPEN', stateReason: null, repository: { nameWithOwner: 'o/r' } })
    return JSON.stringify({ data: { rateLimit, repository: { issue: { subIssues: { nodes: [27, 28, 29].map(node) }, blockedBy: { nodes: [node(24)] }, blocking: { nodes: [] } } } } })
  }
  return reply(cost)(query)
}

test('the refs this session drew, most recent first, once each', () => {
  const A = createEnhancer(TTL, 'a')
  expect(A.recent()).toEqual([])
  A.saw(['o/r#1', 'o/r#2'])
  A.saw(['o/r#3', 'o/r#1'])
  expect(A.recent()).toEqual(['o/r#3', 'o/r#1', 'o/r#2'])
  // In memory only: another session (or a reload) starts empty.
  expect(createEnhancer(TTL, 'b').recent()).toEqual([])
  for (let i = 0; i < 80; i++) A.saw([`o/r#${100 + i}`])
  expect(A.recent()).toHaveLength(50)
  expect(A.recent()[0]).toBe('o/r#179')
})

test('the sub-issue cap reaches the query, clamped', async () => {
  const io = fakeIo(reply(1))
  const A = createEnhancer(TTL, 'a', 3)
  await A.peek(io, ['o/r#1'])
  await A.flush(io)
  expect(io.queries[0]).toContain('subIssues(first: 3)')
  const B = createEnhancer(TTL, 'b', 50)
  await B.peek(io, ['o/r#2'])
  await B.flush(io)
  expect(io.queries[1]).toContain('subIssues(first: 20)')
})

test("the branch's PR: asked once, kept whole in branch:, shared, counted in this session's pts:", async () => {
  const store = new Map<string, unknown>()
  const a = fakeIo(extra(1), store)
  const A = createEnhancer(TTL, 'a')
  expect(await A.branchPr(a, 'o/r', 'feat/json')).toBe(52)
  expect(store.get('branch:o/r:feat/json')).toEqual({ at: NOW, number: 52 })
  expect(store.get(`pts:${dayOf(NOW)}:a`)).toEqual(totals(1, 1, 0))
  expect(await A.branchPr(a, 'o/r', 'feat/json')).toBe(52)
  expect(a.queries).toHaveLength(1)

  // Another session reads it from the store, with no gh call.
  const b = fakeIo(extra(1), store)
  expect(await createEnhancer(TTL, 'b').branchPr(b, 'o/r', 'feat/json')).toBe(52)
  expect(b.queries).toHaveLength(0)
  // Past the cache time it is asked again; two asks at once share one query.
  b.time += TTL
  const B = createEnhancer(TTL, 'c')
  expect(await Promise.all([B.branchPr(b, 'o/r', 'feat/json'), B.branchPr(b, 'o/r', 'feat/json')])).toEqual([52, 52])
  expect(b.queries).toHaveLength(1)
})

test('a failed branch query answers nothing and is not asked again on every key', async () => {
  const io = fakeIo(() => new Error('gh: not logged in'))
  const A = createEnhancer(TTL, 'a')
  expect(await A.branchPr(io, 'o/r', 'main')).toBeUndefined()
  expect(await A.branchPr(io, 'o/r', 'main')).toBeUndefined()
  expect(io.queries).toHaveLength(1)
  expect(io.store.has('branch:o/r:main')).toBe(false)
  expect(io.store.get('error')).toMatchObject({ message: 'gh: not logged in' })
})

test('#N/ past the cap: one query for N alone, kept whole in rel:, counted, reused for the cache time', async () => {
  const store = new Map<string, unknown>()
  const a = fakeIo(extra(1), store)
  const A = createEnhancer(TTL, 'a')
  const more = await A.more(a, 'o/r#26')
  expect(more?.subIssues.map(r => r.number)).toEqual([27, 28, 29])
  expect(more?.blockedBy.map(r => r.number)).toEqual([24])
  expect(a.queries[0]).toContain('issue(number: 26)')
  expect(store.get('rel:o/r#26')).toEqual({ at: NOW, ...more })
  expect(store.get(`pts:${dayOf(NOW)}:a`)).toEqual(totals(1, 1, 1))
  await A.more(a, 'o/r#26')
  expect(a.queries).toHaveLength(1)
  const b = fakeIo(extra(1), store)
  expect((await createEnhancer(TTL, 'b').more(b, 'o/r#26'))?.subIssues).toHaveLength(3)
  expect(b.queries).toHaveLength(0)
})

test('all three kinds of query add up in one pts: key', async () => {
  const io = fakeIo(extra(2))
  const A = createEnhancer(TTL, 'a')
  await A.peek(io, ['o/r#1'])
  await A.flush(io)
  await A.branchPr(io, 'o/r', 'main')
  await A.more(io, 'o/r#26')
  expect(io.store.get(`pts:${dayOf(NOW)}:a`)).toEqual(totals(6, 3, 2))
  expect((await A.snapshot(io)).stats.total).toEqual(totals(6, 3, 2))
})

test('rel: and branch: keys are pruned with ref: keys after 24 h, and cleared with them; points stay', async () => {
  const old = NOW - 25 * 60 * 60_000
  const store = new Map<string, unknown>([
    ['rel:o/r#1', { at: old, subIssues: [], blockedBy: [], blocking: [] }],
    ['rel:o/r#2', { at: NOW, subIssues: [], blockedBy: [], blocking: [] }],
    ['branch:o/r:old', { at: old, number: 1 }],
    ['branch:o/r:new', { at: NOW, number: 2 }],
    ['pts:2026-12-02:x', totals(3, 3, 3)],
  ])
  const io = fakeIo(extra(1), store)
  const A = createEnhancer(TTL, 'a')
  await A.flush(io)
  expect([...store.keys()].sort()).toEqual(['branch:o/r:new', 'pts:2026-12-02:x', 'rel:o/r#2'])
  await A.peek(io, ['o/r#5'])
  await A.flush(io)
  await A.clear(io)
  expect([...store.keys()].filter(k => !k.startsWith('pts:') && k !== 'rate')).toEqual([])
  expect((await A.snapshot(io)).stats.total).toEqual(totals(4, 4, 4))
  // Cleared in memory too: asked again.
  await A.branchPr(io, 'o/r', 'new')
  expect(io.queries.filter(q => q.includes('associatedPullRequests'))).toHaveLength(1)
})

test('settle waits for the batched lookup of keys, or until told to stop', async () => {
  const io = fakeIo(reply(1))
  const A = createEnhancer(TTL, 'a')
  // The flush timer stands in: the lookup lands when it runs.
  const waiting = A.settle(io, ['o/r#4'], new Promise(() => {}))
  await settle()
  expect(io.queries).toHaveLength(0)
  await A.flush(io)
  expect((await waiting).get('o/r#4')?.title).toBe('PR 4')

  // Known already: no wait. Told to stop first: what is known then.
  expect((await A.settle(io, ['o/r#4'], new Promise(() => {}))).get('o/r#4')?.title).toBe('PR 4')
  let stop: () => void = () => {}
  const late = A.settle(io, ['o/r#5'], new Promise<void>(r => (stop = r)))
  await settle()
  stop()
  expect((await late).get('o/r#5')).toBeUndefined()
})

test('branch: and rel: writes the lock turns away are tried again: two busy sessions keep every answer and the exact sum', async () => {
  const store = new Map<string, unknown>()
  const a = fakeIo(extra(1), store, jitter(5))
  const b = fakeIo(extra(2), store, jitter(6))
  a.refuse = busy(7)
  b.refuse = busy(8)
  const A = createEnhancer(TTL, 'a')
  const B = createEnhancer(TTL, 'b')
  for (let i = 0; i < 20; i++) {
    expect(await Promise.all([A.branchPr(a, 'o/r', `a-${i}`), B.branchPr(b, 'o/r', `b-${i}`)])).toEqual([52, 52])
    const [ma, mb] = await Promise.all([A.more(a, `o/r#${100 + i}`), B.more(b, `o/r#${200 + i}`)])
    expect([ma?.subIssues.length, mb?.subIssues.length]).toEqual([3, 3])
  }
  expect(a.sleeps.length + b.sleeps.length).toBeGreaterThan(20)
  expect([...store.keys()].filter(k => k.startsWith('branch:'))).toHaveLength(40)
  expect([...store.keys()].filter(k => k.startsWith('rel:'))).toHaveLength(40)
  // A: 40 queries at 1 point, B: 40 at 2; each #N/ query counts its one ref.
  const { stats } = await createEnhancer(TTL, 'c').snapshot(fakeIo(reply(0), store))
  expect(stats.total).toEqual(totals(40 * 1 + 40 * 2, 80, 40))
  expect(store.has('error')).toBe(false)
})

test('a branch: or rel: write that fails keeps the answer in memory: branchPr and more still answer, and throw nothing', async () => {
  const io = fakeIo(extra(1))
  let isFull = true
  io.refuse = (op, key) => (isFull && key !== 'error' ? new Error(`$.store.${op} failed: the store is over 4 MiB`) : undefined)
  const A = createEnhancer(TTL, 'a')
  expect(await A.branchPr(io, 'o/r', 'feat/json')).toBe(52)
  expect((await A.more(io, 'o/r#26'))?.subIssues.map(r => r.number)).toEqual([27, 28, 29])
  expect(io.store.has('branch:o/r:feat/json')).toBe(false)
  expect(io.store.has('rel:o/r#26')).toBe(false)
  expect(messageOf(io.store.get('error'))).toContain('the store is over 4 MiB')
  // From memory: no query again.
  expect(await A.branchPr(io, 'o/r', 'feat/json')).toBe(52)
  expect((await A.more(io, 'o/r#26'))?.subIssues).toHaveLength(3)
  expect(io.queries).toHaveLength(2)
  // The points the store refused land at the next flush, once writes work again.
  isFull = false
  await A.flush(io)
  expect(io.store.get(`pts:${dayOf(NOW)}:a`)).toEqual(totals(2, 2, 1))
})
