import { expect, test } from 'claude-code/testing'
import { ago, card, cells, fitCard, iconOf, placeAbove } from "./look"

test('each type and state gets its GitHub icon', async () => {
  expect(iconOf({ kind: 'pr', state: 'open' })).toBe('')
  expect(iconOf({ kind: 'pr', state: 'draft' })).toBe('')
  expect(iconOf({ kind: 'pr', state: 'merged' })).toBe('')
  expect(iconOf({ kind: 'pr', state: 'closed' })).toBe('')
  expect(iconOf({ kind: 'issue', state: 'open' })).toBe('')
  expect(iconOf({ kind: 'issue', state: 'completed' })).toBe('')
  expect(iconOf({ kind: 'issue', state: 'not_planned' })).toBe('')
})

test('the card colours who and how, and labels in their own colours', async () => {
  const c = card({ kind: 'issue', state: 'open', title: 'T', author: 'a', labels: [{ name: 'bug', color: 'd73a4a' }, { name: 'docs', color: 'fef2c0' }], comments: 1, assignees: ['b'] })
  expect(c.title).toBe('T')
  expect(c.meta.map(m => m.text)).toEqual(['@a', '→ @b', '\uf41f 1'])
  expect(c.labels).toEqual([
    { text: ' bug ', bg: '#d73a4a', fg: '#ffffff' },
    { text: ' docs ', bg: '#fef2c0', fg: '#0d1117' },
  ])
  const pr = card({ kind: 'pr', state: 'merged', title: 'P', author: 'u', labels: ['old-cached'] as never, review: 'approved', additions: 3, deletions: 1 })
  expect(pr.meta).toEqual([
    { text: '@u', color: '#58a6ff', bold: true },
    { text: '✓ approved', color: '#3fb950' },
    { text: '+3', color: '#3fb950' },
    { text: '−1', color: '#f85149' },
  ])
  expect(pr.labels[0]?.bg).toBe('#30363d')
})

const LONG = {
  kind: 'issue',
  state: 'open',
  title: 'Search: results from another workspace can leak into the index when two syncs race',
  author: 'a-long-username-here',
  labels: [{ name: 'search', color: '5319e7' }],
  comments: 415,
  assignees: [],
} as const

test('a fitted card is never wider than asked, and no row is wider than the card', () => {
  for (const max of [24, 40, 64]) {
    const c = fitCard({ ...LONG, labels: [...LONG.labels], assignees: [] }, '#1122', max)
    expect(c.width).toBeLessThanOrEqual(max)
    const inner = c.width - 4
    expect(cells(c.title)).toBeLessThanOrEqual(inner)
    expect(cells(c.header + c.pill + c.kind)).toBeLessThanOrEqual(inner)
    expect(c.meta.reduce((n, m, i) => n + cells(m.text) + (i ? 2 : 0), 0)).toBeLessThanOrEqual(inner)
    expect(c.height).toBe(6)
  }
  expect(cells('a💬b')).toBe(4)
})

test('a card above a word near the right edge moves left to stay in the window', () => {
  expect(placeAbove(10, 120, 40, 6, 2)).toEqual({ top: -6, left: 0 })
  expect(placeAbove(100, 120, 40, 6, 2)).toEqual({ top: -6, left: -22 })
  expect(placeAbove(5, 30, 40, 6, 2)).toEqual({ top: -6, left: -5 })
})

test('time since the last update, the short way', () => {
  const now = Date.parse('2026-12-03T12:00:00Z')
  const at = (ms: number) => new Date(now - ms).toISOString()
  const MIN = 60_000, H = 60 * MIN, D = 24 * H
  expect(ago(at(20_000), now)).toBe('now')
  expect(ago(at(5 * MIN), now)).toBe('5m')
  expect(ago(at(3 * H), now)).toBe('3h')
  expect(ago(at(2 * D), now)).toBe('2d')
  expect(ago(at(8 * D), now)).toBe('1w')
  expect(ago(at(29 * D), now)).toBe('4w')
  expect(ago(at(65 * D), now)).toBe('2mon')
  expect(ago(at(400 * D), now)).toBe('1y')
  expect(ago(undefined, now)).toBe(undefined)
  expect(ago('not a date', now)).toBe(undefined)
})

test('the age sits on the top row, at the right, and goes before the row wraps', () => {
  const now = Date.parse('2026-12-03T12:00:00Z')
  const info = { ...LONG, labels: [...LONG.labels], assignees: [], updatedAt: '2026-11-26T12:00:00Z' }
  const wide = fitCard(info, '#1122', 64, now)
  expect(wide.age).toBe('1w ago')
  expect(wide.kind).toBe('  issue')
  expect(cells(wide.header + wide.pill + wide.kind + wide.gap + wide.age)).toBe(wide.width - 4)
  const narrow = fitCard(info, '#1122', 24, now)
  expect(cells(narrow.header + narrow.pill + narrow.kind + (narrow.age ? narrow.gap + narrow.age : ''))).toBeLessThanOrEqual(narrow.width - 4)
  expect(fitCard(info, '#1122', 64).age).toBe(undefined)
})
