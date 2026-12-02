import { expect, test } from 'claude-code/testing'
import { createEnhancer, dayOf, type Io } from './enhancer'

const NOW = Date.parse('2026-12-02T10:00:00')

function fakeIo(answer: (query: string) => string | Error) {
  const store = new Map<string, unknown>()
  const io = {
    time: NOW,
    queries: [] as string[],
    redraws: 0,
    store,
    now: async () => io.time,
    gh: async (query: string) => {
      io.queries.push(query)
      const a = answer(query)
      if (a instanceof Error) throw a
      return { exitCode: 0, stdout: a, stderr: '' }
    },
    load: async (k: string) => store.get(k),
    save: async (k: string, v: unknown) => void store.set(k, JSON.parse(JSON.stringify(v))),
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

test('one query for every queued number; cached until the cache time passes', async () => {
  const io = fakeIo(reply(1))
  const enh = createEnhancer(5 * 60_000)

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
  const enh = createEnhancer(60_000)
  await enh.peek(io, ['o/r#1', 'a/b#9'])
  await enh.flush(io)
  const { stats } = await enh.snapshot(io)
  expect(stats.total).toEqual({ points: 4, queries: 2, refs: 2 })
  expect(stats.days[dayOf(NOW)]).toEqual({ points: 4, queries: 2, refs: 2 })
  expect(stats.rate?.remaining).toBe(4000)

  const again = createEnhancer(60_000)
  expect((await again.peek(io, ['a/b#9'])).get('a/b#9')?.title).toBe('PR 9')
  await again.flush(io)
  expect(io.queries).toHaveLength(2)
})

test('a failed lookup is kept as failed, reported, and retried after a minute', async () => {
  let fail = true
  const io = fakeIo(q => (fail ? new Error('gh: not logged in') : reply(1)(q)))
  const enh = createEnhancer(10 * 60_000)
  await enh.peek(io, ['o/r#1'])
  await enh.flush(io)
  expect((await enh.snapshot(io)).stats.lastError?.message).toBe('gh: not logged in')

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
