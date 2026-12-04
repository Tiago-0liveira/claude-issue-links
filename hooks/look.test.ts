import { expect, test } from 'claude-code/testing'
import type { Info, State } from "./github"
import { ago, card, cardBgOf, cells, COLOR, fitCard, frameOf, hasSections, iconOf, INK, itemRow, itemSeg, placeAbove, placeStack, plain, progress, sectionsOf, stackOf, type Frame, type Line, type Parts, type Section } from "./look"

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

// --- 0.6: the hover stack ---

const R = (number: number, state: State = 'open', title = `Item ${number}`, repo = 'acme/app', kind: 'issue' | 'pr' = 'issue') => ({ repo, number, kind, state, title })
const SUBS = [
  R(27, 'open', '--json for the index command'),
  R(29, 'completed', '--json for the search command'),
  R(28, 'open', 'Document the output schema'),
  R(30, 'completed', 'Stable field names across commands'),
  R(33, 'open', 'Exit codes that scripts can trust'),
  R(32, 'completed', '--json for the config command'),
  R(34, 'completed', 'Golden-file tests for the output'),
  R(36, 'open', '--quiet hides the progress bar'),
]
const EPIC: Info = {
  kind: 'issue',
  state: 'open',
  title: 'CLI: machine-readable output for every command',
  author: 'octocat',
  labels: [{ name: 'area:cli', color: '0e8a16' }, { name: 'enhancement', color: 'a2eeef' }],
  comments: 9,
  assignees: ['hubot'],
  rel: {
    parent: R(19, 'open', '0.4: a scriptable CLI'),
    subIssues: { total: 9, completed: 5, items: SUBS },
    blockedBy: { total: 2, items: [R(24), R(21, 'completed')] },
    blocking: { total: 2, items: [R(44), R(46)] },
    closedBy: [R(58, 'open', 'CLI: --json everywhere', 'acme/app', 'pr')],
  },
}
const REF26 = { label: '#26', url: 'https://github.com/acme/app/issues/26', key: 'acme/app#26' }
const ALL: Parts = { parent: true, blockers: true, subIssues: true, links: true }
const text = (l: Line) => l.map(s => s.text).join('')

test('the progress bar: one cell a sub-issue up to 10, then 10 cells rounded down, full only when all are done', () => {
  expect(progress(5, 9)).toEqual({ filled: '▰▰▰▰▰', hollow: '▱▱▱▱' })
  expect(progress(0, 3)).toEqual({ filled: '', hollow: '▱▱▱' })
  expect(progress(9, 20)).toEqual({ filled: '▰▰▰▰', hollow: '▱▱▱▱▱▱' })
  expect(progress(19, 20)).toEqual({ filled: '▰▰▰▰▰▰▰▰▰', hollow: '▱' })
  expect(progress(20, 20)).toEqual({ filled: '▰▰▰▰▰▰▰▰▰▰', hollow: '' })
})

test('a blocker row keeps the items that fit, then +k from the total, not from the list', () => {
  const items = [R(24), R(21, 'completed'), R(22), R(23), R(25)]
  const wide = itemRow('blocked by', 10, items.map(r => itemSeg(r, 'acme/app')), 7, 60)
  expect(text(wide)).toBe('blocked by  #24  #21  #22  #23  #25 +2')
  for (const inner of [20, 26, 30]) {
    const row = itemRow('blocked by', 10, items.map(r => itemSeg(r, 'acme/app')), 7, inner)
    expect(cells(text(row))).toBeLessThanOrEqual(inner)
    const shown = row.filter(s => s.href).length
    expect(text(row).endsWith(` +${7 - shown}`)).toBe(true)
  }
  expect(text(itemRow('blocks', 10, [itemSeg(R(44), 'acme/app')], 1, 40))).toBe('blocks      #44')
  // Done items are dim, keep their icon; another repo's carry its name; each is a link.
  const done = itemSeg(R(21, 'completed', 'x', 'other/lib'), 'acme/app')
  expect(done).toMatchObject({ text: ' other/lib#21', dim: true, color: '#a371f7', href: 'https://github.com/other/lib/issues/21' })
  expect(itemSeg(R(5, 'draft', 'x', 'acme/app', 'pr'), 'acme/app').dim).toBeUndefined()
})

test('section sizes: parent 1 row, the card plus a row per blocker list, sub-issues 1 + items + more, links 1 or 2', () => {
  const s = sectionsOf(EPIC, REF26, { max: 64, parts: ALL, known: () => undefined })
  expect(s.parent?.length).toBe(1)
  expect(text(s.parent?.[0] ?? [])).toMatch(/^parent   #19 0\.4: a scriptable CLI/)
  expect(s.card.length).toBe(6)
  expect(s.card.map(text)[3]).toMatch(/^blocked by  #24  #21/)
  expect(s.card.map(text)[4]).toMatch(/^blocks      #44  #46/)
  expect(s.side?.length).toBe(1 + 8 + 1)
  expect(text(s.side?.[0] ?? [])).toBe('sub-issues 5/9 ▰▰▰▰▰▱▱▱▱')
  expect(text(s.side?.[9] ?? [])).toBe('+1 more')
  // GitHub's own order, not sorted.
  expect((s.side ?? []).slice(1, 9).map(l => Number(/#(\d+)/.exec(text(l))?.[1]))).toEqual(SUBS.map(r => r.number))
  expect(s.links?.map(text)).toEqual(['closed by   #58'])
  expect(s.sideWidth).toBeGreaterThanOrEqual(24)
  expect(s.sideWidth).toBeLessThanOrEqual(44)
  for (const l of s.side ?? []) expect(cells(text(l))).toBeLessThanOrEqual(s.sideWidth - 4)
  for (const l of [...(s.parent ?? []), ...s.card, ...(s.links ?? [])]) expect(cells(text(l))).toBeLessThanOrEqual(s.mainWidth - 4)

  // A PR: "closes" and "contributes to", labels padded alike; a ref not looked up yet is grey, no icon.
  const pr: Info = { kind: 'pr', state: 'open', title: 'CLI: --json for the index command', author: 'hubot', labels: [], rel: { closes: [R(27), R(33)], contributesTo: [{ repo: 'acme/app', number: 26 }] } }
  const p = sectionsOf(pr, { ...REF26, label: '#52', key: 'acme/app#52' }, { max: 64, parts: ALL, known: () => undefined })
  expect(p.links?.map(text)).toEqual(['closes           #27  #33', 'contributes to  #26'])
  expect(p.links?.[1]?.at(-1)).toMatchObject({ text: '#26', color: INK.muted })
  const known = sectionsOf(pr, { ...REF26, label: '#52', key: 'acme/app#52' }, { max: 64, parts: ALL, known: k => (k === 'acme/app#26' ? EPIC : undefined) })
  expect(known.links?.[1]?.at(-1)).toMatchObject({ text: ' #26', color: COLOR.open })

  // At cap 3 the query keeps 3 of 9: 3 rows and +6 more.
  const capped = sectionsOf({ ...EPIC, rel: { subIssues: { total: 9, completed: 5, items: SUBS.slice(0, 3) } } }, REF26, { max: 64, parts: ALL, known: () => undefined })
  expect(capped.side?.length).toBe(1 + 3 + 1)
  expect(text(capped.side?.at(-1) ?? [])).toBe('+6 more')
})

test('the side column is as wide as its rows need, between 24 and 44', () => {
  const short = sectionsOf({ ...EPIC, rel: { subIssues: { total: 1, completed: 0, items: [R(2, 'open', 'x')] } } }, REF26, { max: 64, parts: ALL, known: () => undefined })
  expect(short.sideWidth).toBe(24)
  const long = sectionsOf({ ...EPIC, rel: { subIssues: { total: 1, completed: 0, items: [R(2, 'open', 'y'.repeat(80))] } } }, REF26, { max: 64, parts: ALL, known: () => undefined })
  expect(long.sideWidth).toBe(44)
  expect(text(long.side?.[1] ?? []).endsWith('…')).toBe(true)
})

test('each switch hides only its part; all off leaves the card alone (12)', () => {
  const opts = (parts: Partial<Parts>) => ({ max: 64, parts: { ...ALL, ...parts }, known: () => undefined })
  const all = sectionsOf(EPIC, REF26, opts({}))
  const noParent = sectionsOf(EPIC, REF26, opts({ parent: false }))
  expect(noParent.parent).toBeUndefined()
  expect([noParent.card.length, noParent.side?.length, noParent.links?.length]).toEqual([all.card.length, all.side?.length, all.links?.length])
  const noBlockers = sectionsOf(EPIC, REF26, opts({ blockers: false }))
  expect(noBlockers.card.length).toBe(all.card.length - 2)
  expect(noBlockers.parent?.length).toBe(1)
  const noSubs = sectionsOf(EPIC, REF26, opts({ subIssues: false }))
  expect(noSubs.side).toBeUndefined()
  expect(noSubs.links?.length).toBe(1)
  const noLinks = sectionsOf(EPIC, REF26, opts({ links: false }))
  expect(noLinks.links).toBeUndefined()
  expect(noLinks.side?.length).toBe(all.side?.length)
  const none = sectionsOf(EPIC, REF26, opts({ parent: false, blockers: false, subIssues: false, links: false }))
  expect(hasSections(none)).toBe(false)
  expect(hasSections(all)).toBe(true)
  // An entry cached by 0.5 has no `rel`: nothing beyond the card (11).
  const { rel: _, ...old } = EPIC
  expect(hasSections(sectionsOf(old, REF26, opts({})))).toBe(false)
})

test('placement: right, else left, else the whole stack shifted, else one column below (3)', () => {
  const EDGE = 2
  // Room on the right.
  expect(placeStack(10, 120, 40, 30, EDGE)).toEqual({ side: 'right', x: 10, sideX: 49, left: 10, width: 69 })
  // Not on the right, but on the left: the card keeps its place.
  expect(placeStack(80, 120, 30, 30, EDGE)).toEqual({ side: 'left', x: 80, sideX: 51, left: 51, width: 59 })
  // Neither side by itself, but the two fit side by side: placed as one, left as far as needed.
  expect(placeStack(20, 80, 40, 30, EDGE)).toEqual({ side: 'shifted', x: 9, sideX: 48, left: 9, width: 69 })
  // No room for both: one column as wide as the wider, capped at the window.
  expect(placeStack(10, 70, 40, 44, EDGE)).toEqual({ side: 'below', x: 10, left: 10, width: 44 })
  expect(placeStack(10, 40, 30, 44, EDGE)).toEqual({ side: 'below', x: 0, left: 0, width: 38 })
  // No side column: the card alone, where placeAbove puts it.
  expect(placeStack(100, 120, 40, 0, EDGE)).toEqual({ side: 'none', x: 78, left: 78, width: 40 })
  for (const [col, columns, wm, s] of [[0, 80, 40, 30], [70, 80, 40, 30], [5, 200, 64, 44], [150, 160, 64, 44], [30, 60, 40, 44]] as const) {
    const p = placeStack(col, columns, wm, s, EDGE)
    expect(p.left).toBeGreaterThanOrEqual(0)
    expect(p.left + p.width).toBeLessThanOrEqual(columns - EDGE)
  }
})

const box = (x1: number, y1: number, x2: number, y2: number, lines: string[]): Section => ({ x1, y1, x2, y2, lines: lines.map(t => [{ text: t }]) })
const picture = (f: Frame) => plain(f).map(l => l.trimEnd())

test('the frame: one outline, junctions where sections meet, for the side column right, left and below', () => {
  // Right, the side column shorter: its corner joins the card's border.
  expect(picture(frameOf([box(0, 0, 7, 2, ['p']), box(0, 2, 7, 6, ['c1', 'c2', 'c3']), box(0, 6, 7, 8, ['l']), box(7, 2, 12, 5, ['s1', 's2'])], '#fff'))).toEqual([
    '╭──────╮',
    '│ p    │',
    '├──────┼────╮',
    '│ c1   │ s1 │',
    '│ c2   │ s2 │',
    '│ c3   ├────╯',
    '├──────┤',
    '│ l    │',
    '╰──────╯',
  ])
  // Right, the side column taller: the card's corner joins the side's line.
  expect(picture(frameOf([box(0, 0, 7, 4, ['c1', 'c2', 'c3']), box(7, 0, 12, 6, ['s1', 's2', 's3', 's4', 's5'])], '#fff'))).toEqual([
    '╭──────┬────╮',
    '│ c1   │ s1 │',
    '│ c2   │ s2 │',
    '│ c3   │ s3 │',
    '╰──────┤ s4 │',
    '       │ s5 │',
    '       ╰────╯',
  ])
  // Left, both cases.
  expect(picture(frameOf([box(5, 0, 12, 2, ['p']), box(5, 2, 12, 6, ['c1', 'c2', 'c3']), box(5, 6, 12, 8, ['l']), box(0, 2, 5, 5, ['s1', 's2'])], '#fff'))).toEqual([
    '     ╭──────╮',
    '     │ p    │',
    '╭────┼──────┤',
    '│ s1 │ c1   │',
    '│ s2 │ c2   │',
    '╰────┤ c3   │',
    '     ├──────┤',
    '     │ l    │',
    '     ╰──────╯',
  ])
  expect(picture(frameOf([box(5, 0, 12, 4, ['c1', 'c2', 'c3']), box(0, 0, 5, 6, ['s1', 's2', 's3', 's4', 's5'])], '#fff'))).toEqual([
    '╭────┬──────╮',
    '│ s1 │ c1   │',
    '│ s2 │ c2   │',
    '│ s3 │ c3   │',
    '│ s4 ├──────╯',
    '│ s5 │',
    '╰────╯',
  ])
  // Bottoms level.
  expect(picture(frameOf([box(0, 0, 7, 3, ['c1', 'c2']), box(7, 0, 12, 3, ['s1', 's2'])], '#fff')).at(-1)).toBe('╰──────┴────╯')
  // Below: one column.
  expect(picture(frameOf([box(0, 0, 7, 2, ['p']), box(0, 2, 7, 4, ['c']), box(0, 4, 7, 6, ['s']), box(0, 6, 7, 8, ['l'])], '#fff'))).toEqual([
    '╭──────╮',
    '│ p    │',
    '├──────┤',
    '│ c    │',
    '├──────┤',
    '│ s    │',
    '├──────┤',
    '│ l    │',
    '╰──────╯',
  ])
})

test('the frame leaves the cells outside the sections see-through: each row is drawn as the spans it paints', () => {
  const f = frameOf([box(0, 0, 7, 4, ['c1', 'c2', 'c3']), box(7, 0, 12, 6, ['s1', 's2', 's3', 's4', 's5'])], '#3fb950')
  expect(f.width).toBe(13)
  expect(f.height).toBe(7)
  expect(f.rows[1]?.map(s => s.x)).toEqual([0])
  expect(f.rows[5]?.map(s => s.x)).toEqual([7])
  // Frame glyphs in the colour asked; a row's content keeps its own.
  expect(f.rows[0]?.[0]?.segs[0]).toEqual({ text: '╭──────┬────╮', color: '#3fb950', isBorder: true })
})

test('the stack for #26: one frame in its state colour, sub-issues right, left or below as the window allows (1)', () => {
  const at = (col: number, columns: number) => stackOf(EPIC, REF26, { col, columns, edge: 2, max: 64, parts: ALL, known: () => undefined })
  const right = at(4, 160)
  expect(right?.place.side).toBe('right')
  const rows = right ? plain(right.frame) : []
  expect(rows[0]?.startsWith('╭')).toBe(true)
  expect(rows[2]).toMatch(/^├─+┼─+╮$/)
  expect(rows.some(r => /^│ parent  /.test(r))).toBe(true)
  expect(rows.some(r => /^│ closed by  /.test(r))).toBe(true)
  // The side column is the taller here: the card's corner joins its line, and it ends lower.
  expect(rows.some(r => /^╰─+┤/.test(r))).toBe(true)
  expect(rows.at(-1)).toMatch(/^ +╰─+╯$/)
  // Every #N is a link, other-repo ones to their own repo.
  const hrefs = (right?.frame.rows ?? []).flat().flatMap(s => s.segs).flatMap(s => (s.href ? [s.href] : []))
  for (const n of [19, 24, 21, 44, 46, 27, 29, 28, 30, 33, 32, 34, 36, 58]) expect(hrefs).toContain(`https://github.com/acme/app/issues/${n}`)
  expect(hrefs).toContain(REF26.url)
  expect(at(150, 160)?.place.side).toBe('left')
  expect(at(4, 80)?.place.side).toBe('below')
  const below = at(4, 80)
  expect(below ? plain(below.frame).every(r => r.length === below.frame.width) : false).toBe(true)
  // The stack ends on the row above the ref: its top is minus its height.
  expect(right?.top).toBe(-(right?.frame.height ?? 0))
  // Nothing but the card: no stack, today's card is drawn.
  expect(stackOf({ ...EPIC, rel: {} }, REF26, { col: 4, columns: 160, edge: 2, max: 64, parts: ALL, known: () => undefined })).toBeUndefined()
})

test('the card background setting: hex with or without #, else the default', () => {
  expect(cardBgOf('#1e1e2e')).toBe('#1e1e2e')
  expect(cardBgOf(' 1E1E2E ')).toBe('#1e1e2e')
  expect(cardBgOf('#fff')).toBe('#fff')
  for (const bad of ['', 'black', '#12345', '#ggg', undefined, 42]) expect(cardBgOf(bad)).toBe('#161b22')
})
