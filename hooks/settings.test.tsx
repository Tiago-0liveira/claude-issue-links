import type { ConfigValue } from 'claude-code'
import { expect, mock, test, type TestBody } from 'claude-code/testing'

const ON = { options: { enhancer: true, defaultRepo: 'acme/app' } }
const KEY = 'issue-links.cardBackground'
// One change in the /config menu, as the person makes it.
const change = (value: ConfigValue) => ({ key: KEY, value, previous: '#161b22', provider: { plugin: 'issue-links', tier: 'user' as const }, origin: { kind: 'composer' as const } })

// Beneath the plugin: the settings writer, keeping what it is handed.
const writer = (on: Parameters<TestBody>[1], seen: unknown[]) => {
  mock.store(on, {})
  on('config.set', ($, e) => {
    seen.push(e.value)
    return { value: e.value }
  })
}

test('a hex card background is stored as its fill', ON, async ($, on) => {
  const seen: unknown[] = []
  writer(on, seen)
  expect(await $.config.set(change(' 1E1E2E '))).toEqual({ value: '#1e1e2e' })
  expect(seen).toEqual(['#1e1e2e'])
})

test('a value that is not a hex colour is refused, and empty goes back to the default', ON, async ($, on) => {
  const seen: unknown[] = []
  writer(on, seen)
  const refused = await $.config.set(change('blue'))
  expect(refused.deny).toContain('not a hex colour')
  expect(await $.config.set(change(''))).toEqual({ value: '#161b22' })
  expect(seen).toEqual(['#161b22'])
})
