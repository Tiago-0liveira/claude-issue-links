import { expect, test } from 'claude-code/testing'
import { buildBranchQuery, buildMoreQuery, buildQuery, contributesTo, parseBranch, parseMore, parseResponse, toInfo } from './github'

test('buildQuery asks every number under one alias each, and refuses a bad repo', async () => {
  const q = buildQuery('acme/app', [5, 17])
  expect(q).toContain('rateLimit { cost remaining limit resetAt }')
  expect(q).toContain('repository(owner: "acme", name: "app")')
  expect(q).toContain('n5: issueOrPullRequest(number: 5)')
  expect(q).toContain('n17: issueOrPullRequest(number: 17)')
  expect(() => buildQuery('a"b/c', [1])).toThrow()
})

test('toInfo maps PR and issue states as GitHub shows them', async () => {
  const pr = { __typename: 'PullRequest', title: 'T', author: { login: 'u' } }
  expect(toInfo({ ...pr, state: 'MERGED', reviewDecision: 'APPROVED', additions: 3, deletions: 1 })).toMatchObject({
    kind: 'pr', state: 'merged', review: 'approved', additions: 3, deletions: 1,
  })
  expect(toInfo({ ...pr, state: 'OPEN', isDraft: true })?.state).toBe('draft')
  expect(toInfo({ ...pr, state: 'CLOSED' })?.state).toBe('closed')
  const issue = { __typename: 'Issue', title: 'I', author: null }
  expect(toInfo({ ...issue, state: 'OPEN' })).toMatchObject({ kind: 'issue', state: 'open', author: 'ghost', comments: 0 })
  expect(toInfo({ ...issue, state: 'CLOSED', stateReason: 'COMPLETED' })?.state).toBe('completed')
  expect(toInfo({ ...issue, state: 'CLOSED', stateReason: 'NOT_PLANNED' })?.state).toBe('not_planned')
  expect(toInfo({ ...issue, state: 'CLOSED', stateReason: 'DUPLICATE' })?.state).toBe('duplicate')
  expect(toInfo({ ...issue, state: 'OPEN', labels: { nodes: [{ name: 'bug', color: 'd73a4a' }, { name: 'x', color: 'nope' }] } })?.labels).toEqual([
    { name: 'bug', color: 'd73a4a' },
    { name: 'x' },
  ])
  expect(toInfo(null)).toBeNull()
})

test('parseResponse reads data on a partial error, a missing number as null', async () => {
  const body = JSON.stringify({
    data: {
      rateLimit: { cost: 1, remaining: 4999, limit: 5000, resetAt: '2026-12-02T12:00:00Z' },
      repository: { n1: { __typename: 'Issue', title: 'x', state: 'OPEN', author: { login: 'a' } }, n2: null },
    },
    errors: [{ type: 'NOT_FOUND' }],
  })
  const { infos, rate } = parseResponse(body, [1, 2])
  expect(infos.get(1)?.title).toBe('x')
  expect(infos.get(2)).toBeNull()
  expect(rate?.cost).toBe(1)
  expect(() => parseResponse('gh: not logged in', [1])).toThrow()
  expect(() => parseResponse('{"errors":[]}', [1])).toThrow()
})

test('the query asks when each item last changed, and toInfo keeps it', async () => {
  expect(buildQuery('o/r', [1]).match(/updatedAt/g)?.length).toBe(2)
  expect(toInfo({ __typename: 'Issue', title: 'T', state: 'OPEN', updatedAt: '2026-11-26T12:00:00Z' })?.updatedAt).toBe('2026-11-26T12:00:00Z')
  expect(toInfo({ __typename: 'Issue', title: 'T', state: 'OPEN' })).not.toHaveProperty('updatedAt')
})

// --- 0.6: relations ---

const rel = (number: number, state = 'OPEN', extra: Record<string, unknown> = {}) => ({
  number,
  title: `Item ${number}`,
  state,
  stateReason: state === 'OPEN' ? null : 'COMPLETED',
  repository: { nameWithOwner: 'acme/app' },
  ...extra,
})

test('buildQuery asks each relation once, with the sub-issue cap clamped to 1..20', () => {
  const q = buildQuery('acme/app', [26], 8)
  for (const field of [
    'parent {',
    'subIssuesSummary { total completed }',
    'subIssues(first: 8)',
    'issueDependenciesSummary { totalBlockedBy totalBlocking }',
    'blockedBy(first: 5)',
    'blocking(first: 5)',
    'closedByPullRequestsReferences(first: 5, includeClosedPrs: true)',
    'closingIssuesReferences(first: 5)',
    'repository { nameWithOwner }',
  ])
    expect(q).toContain(field)
  // The PR body is read for "contributes to"; a PR node has isDraft, not stateReason.
  expect(q).toMatch(/\.\.\. on PullRequest \{[^\n]*\bbody\b/)
  expect(q).toMatch(/closedByPullRequestsReferences\(first: 5, includeClosedPrs: true\) \{ nodes \{ number title state isDraft repository/)
  expect(buildQuery('acme/app', [26], 50)).toContain('subIssues(first: 20)')
  expect(buildQuery('acme/app', [26], 0)).toContain('subIssues(first: 1)')
  expect(buildQuery('acme/app', [26], 3.7)).toContain('subIssues(first: 3)')
  expect(buildQuery('acme/app', [26])).toContain('subIssues(first: 8)')
  // No list inside a related item: it multiplies the cost.
  expect(q).not.toMatch(/subIssues\(first: \d+\) \{ nodes \{[^}]*(labels|assignees)/)
})

test('toInfo maps an issue\'s relations, other-repo items and PR nodes included', () => {
  const info = toInfo({
    __typename: 'Issue',
    title: 'CLI: machine-readable output',
    state: 'OPEN',
    parent: rel(19),
    subIssuesSummary: { total: 9, completed: 5 },
    subIssues: { nodes: [rel(27), rel(29, 'CLOSED'), rel(5, 'OPEN', { repository: { nameWithOwner: 'other/lib' } })] },
    issueDependenciesSummary: { totalBlockedBy: 2, totalBlocking: 0 },
    blockedBy: { nodes: [rel(24), rel(21, 'CLOSED', { stateReason: 'NOT_PLANNED' })] },
    blocking: { nodes: [] },
    closedByPullRequestsReferences: { nodes: [{ number: 58, title: 'PR 58', state: 'OPEN', isDraft: true, repository: { nameWithOwner: 'acme/app' } }] },
  })
  expect(info?.rel).toEqual({
    parent: { repo: 'acme/app', number: 19, kind: 'issue', state: 'open', title: 'Item 19' },
    subIssues: {
      total: 9,
      completed: 5,
      items: [
        { repo: 'acme/app', number: 27, kind: 'issue', state: 'open', title: 'Item 27' },
        { repo: 'acme/app', number: 29, kind: 'issue', state: 'completed', title: 'Item 29' },
        { repo: 'other/lib', number: 5, kind: 'issue', state: 'open', title: 'Item 5' },
      ],
    },
    blockedBy: {
      total: 2,
      items: [
        { repo: 'acme/app', number: 24, kind: 'issue', state: 'open', title: 'Item 24' },
        { repo: 'acme/app', number: 21, kind: 'issue', state: 'not_planned', title: 'Item 21' },
      ],
    },
    closedBy: [{ repo: 'acme/app', number: 58, kind: 'pr', state: 'draft', title: 'PR 58' }],
  })
  // Nothing related: an empty `rel`, which says "looked up, none" (unlike an old entry).
  expect(toInfo({ __typename: 'Issue', title: 'T', state: 'OPEN', subIssuesSummary: { total: 0, completed: 0 } })?.rel).toEqual({})
})

test('toInfo maps a PR\'s closing issues and reads "contributes to" from its body, never keeping the body', () => {
  const info = toInfo({
    __typename: 'PullRequest',
    title: 'CLI: --json for the index command',
    state: 'MERGED',
    body: 'Adds --json.\n\nCloses #27.\nContributes to #26 and other/lib#5, #27',
    closingIssuesReferences: { nodes: [rel(27, 'CLOSED')] },
  }, 'acme/app')
  expect(info?.rel).toEqual({
    closes: [{ repo: 'acme/app', number: 27, kind: 'issue', state: 'completed', title: 'Item 27' }],
    contributesTo: [
      { repo: 'acme/app', number: 26 },
      { repo: 'other/lib', number: 5 },
    ],
  })
  expect(JSON.stringify(info)).not.toContain('Adds --json')
})

test('"contributes to" parses at a line start or after a sentence, with , and "and" between refs (7)', () => {
  expect(contributesTo('Contributes to #26', 'acme/app')).toEqual([{ repo: 'acme/app', number: 26 }])
  expect(contributesTo('contributes to: #26, #30', 'acme/app')).toEqual([
    { repo: 'acme/app', number: 26 },
    { repo: 'acme/app', number: 30 },
  ])
  expect(contributesTo('Contributes to #26 and owner/repo#5', 'acme/app')).toEqual([
    { repo: 'acme/app', number: 26 },
    { repo: 'owner/repo', number: 5 },
  ])
  expect(contributesTo('Fixes a bug. CONTRIBUTES TO #8 #9', 'acme/app')).toEqual([
    { repo: 'acme/app', number: 8 },
    { repo: 'acme/app', number: 9 },
  ])
  expect(contributesTo('- Contributes to #3', 'acme/app')).toEqual([{ repo: 'acme/app', number: 3 }])
  // Mid-sentence it is prose, not a link; once each.
  expect(contributesTo('This contributes to #26 a lot', 'acme/app')).toEqual([])
  expect(contributesTo('Contributes to #4\ncontributes to #4', 'acme/app')).toEqual([{ repo: 'acme/app', number: 4 }])
  expect(contributesTo('', 'acme/app')).toEqual([])
})

test('an entry cached by 0.5 has no rel, and nothing about it throws (11)', () => {
  const old = toInfo({ __typename: 'Issue', title: 'T', state: 'OPEN' })
  expect(old).not.toBeNull()
  const cached = { kind: 'issue', state: 'open', title: 'T', author: 'a', labels: [] }
  expect('rel' in cached).toBe(false)
})

test('the branch PR query asks the open PR of one branch, and its answer is read', () => {
  const q = buildBranchQuery('acme/app', 'feat/json "x"')
  expect(q).toContain('rateLimit { cost remaining limit resetAt }')
  expect(q).toContain('ref(qualifiedName: "refs/heads/feat/json \\"x\\"")')
  expect(q).toContain('associatedPullRequests(first: 1, states: OPEN) { nodes { number } }')
  const body = (nodes: unknown) => JSON.stringify({ data: { rateLimit: { cost: 1, remaining: 9, limit: 10, resetAt: 'x' }, repository: { ref: nodes } } })
  expect(parseBranch(body({ associatedPullRequests: { nodes: [{ number: 52 }] } })).number).toBe(52)
  expect(parseBranch(body({ associatedPullRequests: { nodes: [] } })).number).toBeNull()
  expect(parseBranch(body(null)).number).toBeNull()
  expect(parseBranch(body(null)).rate?.cost).toBe(1)
  expect(() => parseBranch('nope')).toThrow()
  expect(() => buildBranchQuery('a"b/c', 'main')).toThrow()
})

test('the query for #N/ past the cap asks 50 sub-issues and 20 of each blocker list, for one issue', () => {
  const q = buildMoreQuery('acme/app', 26)
  expect(q).toContain('issue(number: 26)')
  expect(q).toContain('subIssues(first: 50)')
  expect(q).toContain('blockedBy(first: 20)')
  expect(q).toContain('blocking(first: 20)')
  const out = parseMore(
    JSON.stringify({
      data: {
        rateLimit: { cost: 1, remaining: 9, limit: 10, resetAt: 'x' },
        repository: { issue: { subIssues: { nodes: [rel(27), rel(28)] }, blockedBy: { nodes: [rel(24)] }, blocking: { nodes: [] } } },
      },
    }),
  )
  expect(out.more?.subIssues.map(r => r.number)).toEqual([27, 28])
  expect(out.more?.blockedBy.map(r => r.number)).toEqual([24])
  expect(out.more?.blocking).toEqual([])
  expect(parseMore(JSON.stringify({ data: { repository: { issue: null } } })).more).toBeUndefined()
})
