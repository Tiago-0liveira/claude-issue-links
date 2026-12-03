import { expect, test } from 'claude-code/testing'
import { buildQuery, parseResponse, toInfo } from './github'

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
