import { expect, mock, test } from 'claude-code/testing'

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
const ON = { options: { enhancer: true, defaultRepo: 'acme/app' } }

for (const surface of ['terminal', 'desktop'] as const) {
  test(`${surface}: a known ref gets its emoji in the text and a badge with a hover card`, ON, async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on, { cache: CACHE })
    const seen: string[] = []
    on('ui.render', { component: 'AssistantMessage' }, (_, e, next) => {
      seen.push(e.props.text)
      return next(e)
    })

    const ui = await $.ui.mount({
      plugin: 'issue-links',
      surface,
      component: 'AssistantMessage',
      props: { text: 'Merged #42, closed #17, new #9.', isFirstOfReply: true },
    })
    expect(seen.at(-1)).toBe(
      'Merged **[#42](https://github.com/acme/app/issues/42)** \uf419, ' +
        'closed **[#17](https://github.com/acme/app/issues/17)** \uf41d, ' +
        'new **[#9](https://github.com/acme/app/issues/9)**.',
    )
    const tree = JSON.stringify(await ui.drawn())
    expect(tree).toContain('\uf419 #42 merged')
    expect(tree).toContain('\uf41d #17 done')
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
    expect(hrefs.filter(h => h.includes('issues/42'))).toHaveLength(2)
    expect(hrefs.filter(h => h.includes('issues/17'))).toHaveLength(2)
    expect(tree).toContain('"hover":{"display":"flex"}')
    await ui.unmount()
  })

  test(`${surface}: with the enhancer off nothing is looked up or added`, { options: { defaultRepo: 'acme/app' } }, async ($, on) => {
    mock.clock(on, { now: NOW })
    mock.store(on, { cache: CACHE })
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
    mock.store(on, { cache: CACHE })
    const ui = await $.ui.mount({
      plugin: 'issue-links',
      surface,
      component: 'AskUserQuestion',
      props: { tool: 'AskUserQuestion', questions: [{ question: 'Rebase #42?', header: 'h', multiSelect: false, options: [] }] },
    })
    const tree = JSON.stringify(await ui.drawn())
    expect(tree).toContain('#a371f7')
    expect(tree).toContain('\uf419 #42 merged')
    await ui.unmount()
  })
}

test('/issue-links reports the points this mod spent', ON, async ($, on) => {
  mock.clock(on, { now: NOW })
  mock.store(on, {
    stats: {
      total: { points: 12, queries: 10, refs: 40 },
      days: { '2026-12-02': { points: 3, queries: 3, refs: 9 } },
      rate: { cost: 1, remaining: 4100, limit: 5000, resetAt: '2026-12-02T10:30:00Z', at: NOW },
    },
  })
  const out = await $.command.run({ command: 'issue-links', args: '' } as never)
  const text = JSON.stringify(out)
  expect(text).toContain('Enhancer on, cache 5 min')
  expect(text).not.toContain('issue-links:')
  expect(text).toMatch(/today +3 pts +3 queries +9 refs/)
  expect(text).toMatch(/all time +12 pts/)
  expect(text).toContain('4100/5000 left')
})
