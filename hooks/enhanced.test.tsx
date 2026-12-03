import { expect, mock, test, type TestBody } from 'claude-code/testing'

const NOW = Date.parse('2026-12-02T10:00:00')
const CACHE = {
  'acme/app#42': {
    at: NOW - 60_000,
    info: { kind: 'pr', state: 'merged', title: 'feat(api): add search endpoint', author: 'octocat', labels: [{ name: 'enhancement', color: '0E8A16' }], review: 'approved', additions: 713, deletions: 144 },
  },
  'acme/app#17': {
    at: NOW - 60_000,
    info: { kind: 'issue', state: 'completed', title: 'Search returns stale results', author: 'hubot', labels: [], comments: 1, assignees: [] },
  },
}
// The cache as the store keeps it: one `ref:` key per reference.
const REFS = Object.fromEntries(Object.entries(CACHE).map(([key, entry]) => [`ref:${key}`, entry]))
const ON ={ options: { enhancer: true, defaultRepo: 'acme/app' } }

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a known ref gets its emoji in the text and a badge with a hover card`, ON, async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on, REFS)
    const ui = await $.ui.mount({
      plugin: 'issue-links',
      surface,
      component: 'AssistantMessage',
      props: { text: 'Merged #42, closed #17, new #9.', isFirstOfReply: true },
    })
    const tree = JSON.stringify(await ui.drawn())
    expect(await ui.findAll({ type: 'Markdown' })).toHaveLength(0)
    expect(tree).toContain('"#42 \uf419"')
    expect(tree).toContain('"il-h0"')
    expect(tree).toContain('"il-h1"')
    expect(tree).not.toContain('"il-h2"')
    expect(tree).toContain('#42 \uf419 merged')
    expect(tree).toContain('#17 \uf41d done')
    expect(tree).not.toContain(' #9 ')
    expect(tree).toContain('#161b22')
    expect(tree).toContain('feat(api): add search endpoint')
    expect(tree).toContain('@octocat')
    expect(tree).toContain('✓ approved')
    expect(tree).toContain(' MERGED ')
    expect(tree).toContain(' enhancement ')
    expect(tree).toContain('#0E8A16')
    expect(tree).toContain('"display":"none"')
    const hrefs = (await ui.findAll({ type: 'Link' })).map(l => JSON.stringify(l))
    expect(hrefs.filter(h => h.includes('issues/42'))).toHaveLength(4)
    expect(hrefs.filter(h => h.includes('issues/17'))).toHaveLength(4)
    expect(tree).toContain('"hover":{"display":"flex"}')
    await ui.unmount()
  })

  test(`${surface}: with the enhancer off nothing is looked up or added`, { options: { defaultRepo: 'acme/app' } }, async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on, REFS)
    const ui = await $.ui.mount({
      plugin: 'issue-links',
      surface,
      component: 'AssistantMessage',
      props: { text: 'Merged #42.', isFirstOfReply: true },
    })
    expect(JSON.stringify(await ui.drawn())).not.toContain(' merged')
    await ui.unmount()
  })

  test(`${surface}: links above a question are coloured by state`, ON, async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on, REFS)
    const ui = await $.ui.mount({
      plugin: 'issue-links',
      surface,
      component: 'AskUserQuestion',
      props: { tool: 'AskUserQuestion', questions: [{ question: 'Rebase #42?', header: 'h', multiSelect: false, options: [] }] },
    })
    const tree = JSON.stringify(await ui.drawn())
    expect(tree).toContain('#a371f7')
    expect(tree).toContain('#42 \uf419 merged')
    await ui.unmount()
  })
}

const issueLinks = async ($: Parameters<TestBody>[0], args: string) =>
  JSON.stringify(await $.command.run({ command: 'issue-links', args } as never))

test("/issue-links adds up every session's points: pts:, day: and legacy, a session in two of them once", ON, async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, {
    legacy: {
      total: { points: 12, queries: 10, refs: 40 },
      days: { '2026-12-02': { points: 3, queries: 3, refs: 9 } },
      rate: { cost: 1, remaining: 3900, limit: 5000, resetAt: '2026-12-02T10:30:00Z', at: NOW - 3_600_000 },
    },
    'day:2026-11-20': { s1: { points: 5, queries: 5, refs: 20 }, s2: { points: 1, queries: 1, refs: 2 } },
    // s1 caught mid-fold: still in its pts: key as well as in the day: map.
    'pts:2026-11-20:s1': { points: 5, queries: 5, refs: 20 },
    'pts:2026-12-02:s3': { points: 2, queries: 2, refs: 3 },
    'pts:2026-12-02:s4': { points: 4, queries: 1, refs: 50 },
    rate: { cost: 1, remaining: 4100, limit: 5000, resetAt: '2026-12-02T10:30:00Z', at: NOW },
    ...REFS,
  })
  const text = await issueLinks($, '')
  expect(text).toContain('Enhancer on, cache 5 min')
  expect(text).not.toContain('issue-links:')
  expect(text).toMatch(/today +9 pts +6 queries +62 refs/)
  expect(text).toMatch(/7 days +9 pts/)
  expect(text).toMatch(/all time +24 pts +19 queries +115 refs/)
  expect(text).toContain('4100/5000 left')
  expect(text).toContain('Cache: 2 refs stored, 2 fresh')
})

test('/issue-links clear empties the cache and keeps the points', ON, async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, { ...REFS, 'pts:2026-12-02:s3': { points: 2, queries: 2, refs: 3 } })
  expect(await issueLinks($, '')).toContain('Cache: 2 refs stored, 2 fresh')
  expect(await issueLinks($, 'clear')).toContain('Cache cleared.')
  const after = await issueLinks($, '')
  expect(after).toContain('Cache: 0 refs stored, 0 fresh')
  expect(after).toMatch(/all time +2 pts +2 queries +3 refs/)
})

test('terminal: a plain click on a link in an unusual block opens its card under it, a second closes it', ON, async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, REFS)
  const ui = await $.ui.mount({
    plugin: 'issue-links',
    surface: 'terminal',
    component: 'AssistantMessage',
    props: { text: '```\nintro\n```\n\n- a\n  ```\n  x\n  ```\n  Merged #42 today.\n\n```\n#17\n```', isFirstOfReply: true },
  })
  const drawn = async () => JSON.stringify(await ui.drawn())
  expect(await drawn()).toContain('il-md0')
  expect(await drawn()).not.toContain('il-md1')
  expect(await drawn()).not.toContain('"position":"absolute","top":0')

  const link = { href: 'https://github.com/acme/app/issues/42#il-0' }
  await $.ui.press({ plugin: 'issue-links', key: 'il-md0', link })
  const opened = await drawn()
  expect(opened).toContain('il-md0')
  expect(opened).toContain('il-md1')
  // In the flow, right under its block and before the next: it covers no text.
  expect(opened).not.toContain('"position":"absolute","top":0')
  const card = opened.indexOf('feat(api): add search endpoint')
  expect(card).toBeGreaterThan(opened.indexOf('il-md1'))
  expect(card).toBeLessThan(opened.indexOf('il-md2'))

  await $.ui.press({ plugin: 'issue-links', key: 'il-md0', link })
  expect(await drawn()).not.toContain('il-md1')
  await ui.unmount()
})

// The badge row's own text: a reference, its icon, then the state word.
const BADGE_42 = '#42  merged'
const BADGE_17 = '#17  done'

type Body = Parameters<TestBody>

/** Draws one message on the terminal and returns its tree as text; `ready` must have run first. */
const drawnAs = async ($: Body[0], component: 'AssistantMessage' | 'UserMessage', text: string) => {
  const props = component === 'AssistantMessage' ? { text, isFirstOfReply: true } : { text, origin: { kind: 'prompt' }, isExpanded: true }
  const ui = await $.ui.mount({ plugin: 'issue-links', surface: 'terminal', component, props } as never)
  const tree = JSON.stringify(await ui.drawn())
  await ui.unmount()
  return tree
}

const ready = (on: Body[1]) => {
  mock.clock(on, { now: NOW })
  mock.store(on, REFS)
}

test('badges "off": no row under replies or your own messages', { options: { ...ON.options, badges: 'off' } }, async ($, on) => {
  ready(on)
  expect(await drawnAs($, 'AssistantMessage', 'Merged #42, closed #17.')).not.toContain(BADGE_42)
  expect(await drawnAs($, 'UserMessage', 'look at #42')).not.toContain(BADGE_42)
})

test('badges "without hover": only refs with no hover card in the text keep one', { options: { ...ON.options, badges: 'without hover' } }, async ($, on) => {
  ready(on)
  // Both refs drawn by the mod with a hover card: no row.
  const reply = await drawnAs($, 'AssistantMessage', 'Merged #42, closed #17.')
  expect(reply).toContain('"il-h0"')
  expect(reply).not.toContain(BADGE_42)
  expect(reply).not.toContain(BADGE_17)
  // #17 only in a block left to markdown (code inside a list item): it keeps its badge.
  const mixed = await drawnAs($, 'AssistantMessage', 'Merged #42.\n\n- a\n  ```\n  x\n  ```\n  closed #17')
  expect(mixed).not.toContain(BADGE_42)
  expect(mixed).toContain(BADGE_17)
  // Your own message has no hover in its text: its badges stay.
  expect(await drawnAs($, 'UserMessage', 'look at #42')).toContain(BADGE_42)
})
