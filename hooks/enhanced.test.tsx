import type { PromptAutocompleteInput, PromptAutocompleteResult, PromptChangeInput, PromptChangeResult, PromptEditInput, PromptEditResult } from 'claude-code'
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
  expect(await drawn()).not.toContain('"marginTop":1,"marginLeft"')

  const link = { href: 'https://github.com/acme/app/issues/42#il-0' }
  await $.ui.press({ plugin: 'issue-links', key: 'il-md0', link })
  const opened = await drawn()
  expect(opened).toContain('il-md0')
  expect(opened).toContain('il-md1')
  // In the flow, right under its block and before the next: it covers no text.
  expect(opened).toMatch(/"marginTop":1,"marginLeft":\d+,"width":\d+/)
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

test('a card background in the settings fills every card', { options: { ...ON.options, cardBackground: '1E1E2E' } }, async ($, on) => {
  ready(on)
  const reply = await drawnAs($, 'AssistantMessage', 'Merged #42, closed #17.')
  expect(reply).toContain('"il-h0"')
  expect(reply).toContain('"backgroundColor":"#1e1e2e"')
  expect(reply).not.toContain('#161b22')
})

test('with the border left unfilled, only the card\'s inside takes the background', { options: { ...ON.options, cardBackground: '#1e1e2e', fillBorder: false } }, async ($, on) => {
  ready(on)
  const reply = await drawnAs($, 'AssistantMessage', 'Merged #42.')
  // The fill sits on the inside's runs of text, never on a row's box or a border glyph.
  expect(reply).toContain('"backgroundColor":"#1e1e2e","bold":true},"children":["feat(api): add search endpoint"]')
  expect(reply).not.toContain('"height":1,"backgroundColor"')
  expect(reply).not.toMatch(/"backgroundColor":"#1e1e2e"\},"children":\["[╭╮╰╯│─]/)
})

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

// --- 0.6: the hover stack, # autocomplete and the draft ---

const rel = (number: number, state = 'open', title = `Item ${number}`, repo = 'acme/app', kind = 'issue') => ({ repo, number, kind, state, title })
const SUBS = [
  rel(27, 'open', '--json for the index command'),
  rel(29, 'completed', '--json for the search command'),
  rel(28, 'open', 'Document the output schema'),
  rel(30, 'completed', 'Stable field names across commands'),
  rel(33, 'open', 'Exit codes that scripts can trust'),
  rel(32, 'completed', '--json for the config command'),
  rel(34, 'completed', 'Golden-file tests for the output'),
  rel(36, 'open', '--quiet hides the progress bar'),
]
const EPIC = {
  kind: 'issue',
  state: 'open',
  title: 'CLI: machine-readable output for every command',
  author: 'octocat',
  labels: [{ name: 'area:cli', color: '0e8a16' }],
  comments: 9,
  assignees: ['hubot'],
  rel: {
    parent: rel(19, 'open', '0.4: a scriptable CLI'),
    subIssues: { total: 9, completed: 5, items: SUBS },
    blockedBy: { total: 2, items: [rel(24, 'open', 'Settle the output schema'), rel(21, 'completed', 'Config loader')] },
    blocking: { total: 2, items: [rel(44, 'open', 'Shell completions'), rel(5, 'open', 'Vendored lib', 'other/lib')] },
    closedBy: [rel(58, 'open', 'CLI: --json everywhere', 'acme/app', 'pr')],
  },
}
const { rel: _, ...EPIC_OLD } = EPIC
const STACK_REFS = {
  ...REFS,
  'ref:acme/app#26': { at: NOW - 60_000, info: EPIC },
  'ref:acme/app#27': { at: NOW - 60_000, info: { kind: 'issue', state: 'open', title: '--json for the index command', author: 'hubot', labels: [], comments: 2, assignees: [], rel: { parent: rel(26, 'open', 'CLI: machine-readable output for every command') } } },
  'ref:acme/app#52': {
    at: NOW - 60_000,
    info: { kind: 'pr', state: 'open', title: 'CLI: --json output for search', author: 'hubot', labels: [], rel: { closes: [rel(27)], contributesTo: [{ repo: 'acme/app', number: 26 }] } },
  },
  'ref:acme/app#60': { at: NOW - 60_000, info: { ...EPIC_OLD, title: 'An entry cached by 0.5' } },
  'ref:acme/app#61': { at: NOW - 60_000, info: { ...EPIC_OLD, title: 'An issue with nothing related', rel: {} } },
  'ref:acme/app#62': { at: NOW - 60_000, info: EPIC_OLD },
}

const stackTree = async ($: Body[0], text: string, columns: number) => {
  const ui = await $.ui.mount({ plugin: 'issue-links', surface: 'terminal', component: 'AssistantMessage', props: { text, isFirstOfReply: true }, viewport: { columns, rows: 50 } })
  const tree = JSON.stringify(await ui.drawn())
  const hrefs = (await ui.findAll({ type: 'Link' })).map(l => (l as { props?: { href?: string } }).props?.href ?? '')
  await ui.unmount()
  return { tree, hrefs }
}

const WIDE = 'Start from #26.'
const RIGHT_EDGE = `${'a '.repeat(50)}#26`

test('1: #26 shows one frame in its state colour: parent on top, blockers on the card, sub-issues beside it, closed by under it', ON, async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, STACK_REFS)
  const { tree, hrefs } = await stackTree($, WIDE, 160)
  // Right: the parent's divider meets the sub-issues' top border.
  expect(tree).toMatch(/"├─+┼─+╮"/)
  expect(tree).toContain('"parent  "')
  expect(tree).toContain('"blocked by"')
  expect(tree).toContain('"blocks    "')
  expect(tree).toContain('"sub-issues"')
  expect(tree).toContain('" 5/9 "')
  expect(tree).toContain('"+1 more"')
  expect(tree).toContain('"closed by "')
  expect(tree).toContain(`"color":"#3fb950"`)
  expect(tree).toContain('"hover":{"display":"flex"}')
  // 6: every #N in the stack is a link, another repo's to its own.
  for (const n of [19, 24, 21, 44, 27, 29, 28, 30, 33, 32, 34, 36, 58]) expect(hrefs).toContain(`https://github.com/acme/app/issues/${n}`)
  expect(hrefs).toContain('https://github.com/other/lib/issues/5')
  expect(tree).toContain('other/lib#5')

  // Left: the ref near the right edge; below: a narrow window.
  expect((await stackTree($, RIGHT_EDGE, 160)).tree).toMatch(/"╭─+┼─+┤"/)
  const below = (await stackTree($, WIDE, 80)).tree
  expect(below).not.toContain('┼')
  expect(below.indexOf('"sub-issues"')).toBeGreaterThan(below.indexOf('"blocks    "'))
  expect(below.indexOf('"closed by "')).toBeGreaterThan(below.indexOf('"+1 more"'))
})

test('2 and 11: an issue with nothing related, and an entry cached by 0.5, draw today\'s card', ON, async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, STACK_REFS)
  for (const text of ['See #61.', 'See #60.']) {
    const { tree } = await stackTree($, text, 160)
    // The card alone, its outline drawn as text so the fill reaches it: one box, no joins.
    expect(tree).toContain('╭')
    expect(tree).not.toContain('"borderStyle"')
    expect(tree).not.toMatch(/[├┤┬┴┼]/)
    expect(tree).not.toContain('"parent  "')
  }
})

test('the badge hover and the click card show the stack too', ON, async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, STACK_REFS)
  // A word and its badge: two stacks.
  const { tree } = await stackTree($, WIDE, 160)
  expect(tree.match(/"├─+┼─+╮"/g)?.length).toBe(2)
  const ui = await $.ui.mount({
    plugin: 'issue-links',
    surface: 'terminal',
    component: 'AssistantMessage',
    props: { text: '- a\n  ```\n  x\n  ```\n  Start from #26.', isFirstOfReply: true },
    viewport: { columns: 160, rows: 50 },
  })
  await $.ui.press({ plugin: 'issue-links', key: 'il-md0', link: { href: 'https://github.com/acme/app/issues/26#il-0' } })
  const opened = JSON.stringify(await ui.drawn())
  expect(opened.match(/"├─+┼─+╮"/g)?.length).toBe(2)
  await ui.unmount()
})

for (const [part, gone] of [
  ['showParent', '"parent  "'],
  ['showBlockers', '"blocked by"'],
  ['showSubIssues', '"sub-issues"'],
  ['showLinks', '"closed by "'],
] as const) {
  test(`12: ${part} off hides only its part of the stack`, { options: { ...ON.options, [part]: false } }, async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on, STACK_REFS)
    const { tree } = await stackTree($, WIDE, 160)
    expect(tree).not.toContain(gone)
    for (const other of ['"parent  "', '"blocked by"', '"sub-issues"', '"closed by "'].filter(o => o !== gone)) expect(tree).toContain(other)
    // Sub-issues off: one column, no junction with a side.
    if (part === 'showSubIssues') expect(tree).not.toContain('┼')
  })
}

const ALL_OFF = { options: { ...ON.options, showParent: false, showBlockers: false, showSubIssues: false, showLinks: false } }

test("12: all four off draws exactly today's card", ALL_OFF, async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, STACK_REFS)
  // #62 is #26 as 0.5 cached it, with no relations: today's card.
  const today = (await stackTree($, 'Start from #62.', 160)).tree.replaceAll('62', '26')
  const off = (await stackTree($, WIDE, 160)).tree
  expect(off).toBe(today)
  expect(off).not.toMatch(/[├┤┬┴┼]/)
})

/** gh and git as the tests answer them: the branch PR is #52, a looked-up number an open issue named after it; gh answers `lateMs` late. */
function world(on: Body[1], calls: string[][], clock?: { sleep: (ms: number) => Promise<void> }, late = { ms: 0 }) {
  on('process.run', async (_, e) => {
    calls.push([...e.argv])
    if (e.argv[0] === 'gh' && late.ms && clock) await clock.sleep(late.ms)
    const out = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] === 'git' && e.argv[1] === 'branch') return out('feat/json\n')
    if (e.argv[0] === 'git') return out('git@github.com:acme/app.git\n')
    const query = e.argv.find(a => a.startsWith('query=')) ?? ''
    const rateLimit = { cost: 1, remaining: 4000, limit: 5000, resetAt: '2026-12-02T11:00:00Z' }
    if (query.includes('associatedPullRequests')) return out(JSON.stringify({ data: { rateLimit, repository: { ref: { associatedPullRequests: { nodes: [{ number: 52 }] } } } } }))
    const node = (n: number, state = 'OPEN') => ({ number: n, title: `Sub ${n}`, state, stateReason: state === 'OPEN' ? null : 'COMPLETED', repository: { nameWithOwner: 'acme/app' } })
    if (query.includes('subIssues(first: 50)'))
      return out(JSON.stringify({ data: { rateLimit, repository: { issue: { subIssues: { nodes: [...SUBS.map(s => ({ ...node(s.number, s.state === 'open' ? 'OPEN' : 'CLOSED'), title: s.title })), node(37)] }, blockedBy: { nodes: [] }, blocking: { nodes: [] } } } } }))
    const repository = Object.fromEntries([...query.matchAll(/n(\d+): issueOrPullRequest/g)].map(([, n]) => [`n${n}`, { __typename: 'Issue', title: `Looked up ${n}`, state: 'OPEN', author: { login: 'u' } }]))
    return out(JSON.stringify({ data: { rateLimit, repository } }))
  })
  on('command.register', () => ({ value: { command: 'issue-links' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.autocomplete', () => ({ suggestions: [] }))
}

/** The prompt events a test raises as the engine does: the kit runs them, though its `$` types only the calls a plugin makes. */
type PromptEvents = {
  autocomplete: (e: PromptAutocompleteInput) => Promise<PromptAutocompleteResult>
  edit: (e: PromptEditInput) => Promise<PromptEditResult>
  change: (e: PromptChangeInput) => Promise<PromptChangeResult>
}
const prompt = ($: Body[0]) => ($ as unknown as { prompt: PromptEvents }).prompt

const typed = (text: string) => {
  const token = /\S*$/.exec(text)?.[0] ?? ''
  return { text, cursor: text.length, token, start: text.length - token.length }
}

test('8: # lists the branch PR, then this session\'s refs, then their relations, each saying why', ON, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, STACK_REFS)
  const calls: string[][] = []
  world(on, calls)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await drawnAs($, 'AssistantMessage', 'Start from #26.')

  const rows = (await prompt($).autocomplete(typed('rebase this onto the fix from #'))).suggestions
  expect(rows[0]).toEqual({ text: '#52', label: '#52  CLI: --json output for search', description: 'this branch' })
  expect(rows[1]).toMatchObject({ text: '#26', description: 'in this session' })
  expect(rows.slice(2).map(r => [r.text, r.description])).toEqual([
    ['#19', 'parent of #26'],
    ['#24', 'blocks #26'],
    ['#21', 'blocks #26'],
    ['#44', 'blocked by #26'],
    ['other/lib#5', 'blocked by #26'],
    ['#27', 'sub-issue of #26'],
    ['#29', 'sub-issue of #26'],
    ['#28', 'sub-issue of #26'],
  ])
  expect(rows).toHaveLength(10)
  expect(calls.some(c => c.join(' ') === 'git branch --show-current')).toBe(true)

  // #json: by the words of the title.
  const json = (await prompt($).autocomplete(typed('#json'))).suggestions
  expect(json.map(r => r.text)).toEqual(['#52', '#27', '#29', '#32', '#58'])
  // Digits match the number's start; the number typed, looked up, comes first.
  const two = prompt($).autocomplete(typed('#2'))
  await clock.advance(750)
  expect((await two).suggestions.map(r => r.text)).toEqual(['#2', '#26', '#24', '#21', '#27', '#29', '#28'])
  // Taking a row writes its text: plain #27.
  expect(json[1]?.text).toBe('#27')
})

test("8: #26/ walks #26's relations in the stack's order, past the cap with one more query", ON, async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, STACK_REFS)
  const calls: string[][] = []
  world(on, calls)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const rows = (await prompt($).autocomplete(typed('rebase onto #26/'))).suggestions
  expect(rows.map(r => [r.text, r.description])).toEqual([
    ['#19', 'parent'],
    ['#24', 'blocked by · open'],
    ['#21', 'blocked by · done'],
    ['#44', 'blocks · open'],
    ['other/lib#5', 'blocks · open'],
    ['#27', 'sub-issue · open'],
    ['#29', 'sub-issue · done'],
    ['#28', 'sub-issue · open'],
    ['#30', 'sub-issue · done'],
    ['#33', 'sub-issue · open'],
    ['#32', 'sub-issue · done'],
    ['#34', 'sub-issue · done'],
    ['#36', 'sub-issue · open'],
    ['#37', 'sub-issue · open'],
    ['#58', 'closed by · open'],
  ])
  expect(rows[0]?.label).toBe('#19  0.4: a scriptable CLI')
  expect(calls.filter(c => c.some(a => a.includes('subIssues(first: 50)')))).toHaveLength(1)
  expect((await prompt($).autocomplete(typed('#26/json'))).suggestions.map(r => r.text)).toEqual(['#27', '#29', '#32', '#58'])
  // A PR's: closes, then contributes to.
  expect((await prompt($).autocomplete(typed('#52/'))).suggestions.map(r => [r.text, r.description])).toEqual([
    ['#27', 'closes · open'],
    ['#26', 'contributes to · open'],
  ])
})

test('9: an uncached #4 shows its row once its lookup lands, within 1.5 s', ON, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, STACK_REFS)
  const calls: string[][] = []
  const late = { ms: 0 }
  world(on, calls, clock, late)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const asked = prompt($).autocomplete(typed('see #4'))
  await clock.advance(750)
  const rows = (await asked).suggestions
  expect(rows[0]).toEqual({ text: '#4', label: '#4  Looked up 4', description: 'open issue' })
  // Not there in 1.5 s (gh answers in 5): answered with what is known.
  late.ms = 5_000
  const slow = prompt($).autocomplete(typed('see #9999'))
  await clock.advance(1600)
  expect((await slow).suggestions.map(r => r.text)).not.toContain('#9999')
  await clock.advance(5_000)
})

test('10: refs in the draft take their state colour, with a dim icon and word drawn after them; the draft is unchanged', ON, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, STACK_REFS)
  const calls: string[][] = []
  world(on, calls)
  const painted: unknown[] = []
  let box = { text: '', cursor: 0 }
  on('prompt.edit', (_, e) => ({ text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end), cursor: e.start + e.inputText.length }))
  on('prompt.change', (_, e) => ({ text: e.text }))
  on('prompt.paint', (_, e) => (painted.push(e), { value: { isPainted: true, text: e.text ?? '', cursor: 0 } }))
  on('prompt.read', () => ({ value: box }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const r = await prompt($).edit({ origin: { kind: 'composer' }, text: 'rebase onto #2', cursor: 14, start: 14, end: 14, inputText: '7' })
  expect(r.text).toBe('rebase onto #27')
  expect(r.decorations).toEqual([
    { start: 12, end: 15, color: '#3fb950', bold: true },
    { start: 15, end: 15, virtualText: '  open', color: '#3fb950', dimColor: true },
  ])

  // A change no edit carried (history): painted with $.prompt.paint.
  await prompt($).change({ text: 'merged #42', cursor: 10, origin: { kind: 'history' } })
  expect(painted.at(-1)).toEqual({ text: 'merged #42', decorations: [
    { start: 7, end: 10, color: '#a371f7', bold: true },
    { start: 10, end: 10, virtualText: '  merged', color: '#a371f7', dimColor: true },
  ] })

  // A ref not known yet is painted once its lookup lands, from the box as it reads then.
  box = { text: 'close #4 now', cursor: 12 }
  await prompt($).change({ text: box.text, cursor: 12, origin: { kind: 'history' } })
  expect(painted.at(-1)).toEqual({ text: 'close #4 now', decorations: [] })
  await clock.advance(750)
  expect(painted.at(-1)).toEqual({ text: 'close #4 now', decorations: [
    { start: 6, end: 8, color: '#3fb950', bold: true },
    { start: 8, end: 8, virtualText: '  open', color: '#3fb950', dimColor: true },
  ] })
})

test('with the enhancer off, # suggests nothing and the draft is not painted', { options: { defaultRepo: 'acme/app' } }, async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, STACK_REFS)
  on('prompt.autocomplete', () => ({ suggestions: [] }))
  on('prompt.edit', (_, e) => ({ text: e.text + e.inputText, cursor: e.cursor + 1 }))
  expect((await prompt($).autocomplete(typed('#'))).suggestions).toEqual([])
  expect((await prompt($).edit({ origin: { kind: 'composer' }, text: 'see #2', cursor: 6, start: 6, end: 6, inputText: '7' })).decorations).toBeUndefined()
})

for (const [cap, first] of [[3, 3], [8, 8], [50, 20]] as const) {
  test(`4: a sub-issue cap of ${cap} in the settings fetches ${first}`, { options: { ...ON.options, subIssueCap: cap } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    mock.store(on, {})
    const calls: string[][] = []
    world(on, calls)
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await drawnAs($, 'AssistantMessage', 'See #99.')
    await clock.advance(750)
    const query = calls.flat().find(a => a.includes('n99: issueOrPullRequest')) ?? ''
    expect(query).toContain(`subIssues(first: ${first})`)
  })
}

test('12: with all four switches off, the query, # and #N/ are as with all on', ALL_OFF, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on, STACK_REFS)
  const calls: string[][] = []
  world(on, calls)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await drawnAs($, 'AssistantMessage', 'Start from #26, and #99.')
  await clock.advance(750)
  const query = calls.flat().find(a => a.includes('n99: issueOrPullRequest')) ?? ''
  for (const field of ['parent {', 'subIssues(first: 8)', 'blockedBy(first: 5)', 'closedByPullRequestsReferences', 'closingIssuesReferences']) expect(query).toContain(field)
  const rows = (await prompt($).autocomplete(typed('#'))).suggestions
  expect(rows.map(r => r.description).slice(0, 4)).toEqual(['this branch', 'in this session', 'in this session', 'parent of #26'])
  expect((await prompt($).autocomplete(typed('#26/'))).suggestions).toHaveLength(15)
})

// The reply that showed the gap: a table wider than the window, its first
// column written by Claude as links.
const WIDE_TABLE = [
  '| # | What | Decision |',
  '|---|---|---|',
  '| [#42](https://github.com/acme/app/pull/42) | Linking a worker to a user ignores the core user rules (rank, visibility) and nobody notices until much later | None for this half. The other half (another company holding the username) goes with #17 and needs the PO. |',
  '| [#17](https://github.com/acme/app/issues/17) | Short | None needed |',
].join('\n')

test('a wide table is drawn by the mod, wrapped to the window, with a hover card on every reference in it', ON, async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, REFS)
  const ui = await $.ui.mount({ plugin: 'issue-links', surface: 'terminal', component: 'AssistantMessage', props: { text: WIDE_TABLE, isFirstOfReply: true }, viewport: { columns: 100, rows: 50 } })
  const tree = JSON.stringify(await ui.drawn())
  expect(await ui.findAll({ type: 'Markdown' })).toHaveLength(0)
  // Three sightings, each with its card: the two written links and the bare #17.
  for (const key of ['"il-h0"', '"il-h1"', '"il-h2"']) expect(tree).toContain(key)
  expect(tree).toContain('"#42 "')
  // The written link keeps its address.
  expect((await ui.findAll({ type: 'Link' })).map(l => JSON.stringify(l)).some(h => h.includes('"https://github.com/acme/app/pull/42"'))).toBe(true)
  // Borders run down every line of a wrapped row, and a rule parts the rows.
  expect(tree).toContain('│ \\n│ ')
  expect(tree.split('├').length - 1).toBe(2)
  // No line is wider than the window.
  const top = /┌[─┬]+┐/.exec(tree)?.[0] ?? ''
  expect(top.length).toBeLessThanOrEqual(100 - 4)
  expect(top.length).toBeGreaterThan(80)
  await ui.unmount()
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: each reference in a question has a row with its title above the dialog`, ON, async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on, REFS)
    const ask = async (question: string) => {
      const ui = await $.ui.mount({
        plugin: 'issue-links',
        surface,
        component: 'AskUserQuestion',
        props: { tool: 'AskUserQuestion', questions: [{ question, header: 'h', multiSelect: false, options: [] }] },
      })
      const tree = JSON.stringify(await ui.drawn())
      await ui.unmount()
      return tree
    }
    const two = await ask('Rebase #42 onto #17, or wait for #9?')
    expect(two).toContain('#42  merged')
    expect(two).toContain('  feat(api): add search endpoint')
    expect(two).toContain('  Search returns stale results')
    expect(two).toContain('"#9"')
    expect(two).not.toContain('Refs: ')
    // Twelve still get a row each, cut to one row of the dialog's budget.
    const twelve = await ask(`#42 #17 ${Array.from({ length: 10 }, (_, i) => `#${100 + i}`).join(' ')}`)
    expect(twelve).toContain('  feat(api): add search en…')
    expect(twelve).not.toContain('Refs: ')
    // More than that: the one row of links.
    const many = await ask(`#42 #17 ${Array.from({ length: 11 }, (_, i) => `#${100 + i}`).join(' ')}`)
    expect(many).toContain('Refs: ')
    expect(many).not.toContain('feat(api)')
  })
}
