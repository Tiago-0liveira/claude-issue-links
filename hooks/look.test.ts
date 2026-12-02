import { expect, test } from 'claude-code/testing'
import { card, iconOf } from './look'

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
