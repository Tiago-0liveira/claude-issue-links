import { expect, test } from 'claude-code/testing'
import { findRefs, linkify, questionText, refsInMarkdown, repoOfRemote } from './linkify'

const url = (n: number, repo = 'acme/app') => `https://github.com/${repo}/issues/${n}`

test('bare and prefixed references become links', async () => {
  expect(linkify('see #42 and PR #17.')).toBe(
    `see **[#42](${url(42)})** and PR **[#17](${url(17)})**.`,
  )
  expect(linkify('(#12), #7')).toBe(`(**[#12](${url(12)})**), **[#7](${url(7)})**`)
  expect(linkify('acme/app#9')).toBe(`**[acme/app#9](${url(9, 'acme/app')})**`)
})

test('code, links, URLs and non-references are left alone', async () => {
  const kept = [
    'run `gh pr view #42` now',
    '```\ngit log --grep #42\n```',
    '[#42](https://example.com)',
    'https://github.com/acme/app/pull/42#issuecomment-1',
    'colour #fff and #1234567, entity &#123;, word abc#12, ##5, #12a',
    '# Heading',
  ]
  for (const text of kept) expect(linkify(text)).toBe(text)
})

test('text after a code span is still linked', async () => {
  expect(linkify('`x` #5')).toBe(`\`x\` **[#5](${url(5)})**`)
})

test('findRefs lists each reference once, skipping URLs', async () => {
  expect(findRefs('#5 and acme/app#9, again #5, https://x.io/a#7')).toEqual([
    { label: '#5', url: url(5), key: 'acme/app#5' },
    { label: 'acme/app#9', url: url(9, 'acme/app'), key: 'acme/app#9' },
  ])
})

test('questionText reads questions, headers, options and previews', async () => {
  const text = questionText([
    { question: 'Rebase #1?', header: 'H #2', options: [{ label: 'L #3', description: 'D #4', preview: 'P #5' }] },
  ])
  expect(findRefs(text).map(r => r.label)).toEqual(['#1', '#2', '#3', '#4', '#5'])
})

test('linkify writes a suffix after each link, and refsInMarkdown skips code', async () => {
  expect(linkify('#5 and #6', 'a/b', r => (r.key === 'a/b#5' ? ' X' : ''))).toBe(
    `**[#5](${url(5, 'a/b')})** X and **[#6](${url(6, 'a/b')})**`,
  )
  expect(refsInMarkdown('#1 `#2` [#3](x) #1 o/r#4', 'a/b').map(r => r.key)).toEqual(['a/b#1', 'o/r#4'])
})

test('repoOfRemote reads owner/repo from GitHub remotes only', async () => {
  expect(repoOfRemote('https://github.com/acme/app.git\n')).toBe('acme/app')
  expect(repoOfRemote('git@github.com:acme/app.git')).toBe('acme/app')
  expect(repoOfRemote('ssh://git@github.com/acme/my.app')).toBe('acme/my.app')
  expect(repoOfRemote('https://gitlab.com/acme/app.git')).toBeUndefined()
  expect(repoOfRemote(undefined)).toBeUndefined()
})

test('with no repo, a bare #N stays plain and owner/repo#N still links', async () => {
  expect(linkify('#5 and acme/app#9', '')).toBe(`#5 and **[acme/app#9](${url(9, 'acme/app')})**`)
  expect(refsInMarkdown('#5 acme/app#9', '').map(r => r.key)).toEqual(['acme/app#9'])
  expect(findRefs('#5', '')).toEqual([])
})
