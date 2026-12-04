import { expect, test } from 'claude-code/testing'
import { findRefs, linkify, questionText, refSpans, refsInMarkdown, repoOfRemote, blockRanges, tagLinks, tagOf } from './linkify'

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

test('tagLinks makes each sighting unique, blockRanges cut at blank lines outside fences', () => {
  const { text, tags } = tagLinks(linkify('#1 and #1', 'o/r'))
  expect(text).toBe('**[#1](https://github.com/o/r/issues/1#il-0)** and **[#1](https://github.com/o/r/issues/1#il-1)**')
  expect(tags.map(t => t.key)).toEqual(['o/r#1', 'o/r#1'])
  expect(tagOf('https://github.com/o/r/issues/1#il-1')).toBe(1)
  expect(tagOf('https://github.com/o/r/issues/1')).toBeUndefined()

  const md = 'a\n\n```\nx\n\ny #il-0)\n```\n\nb #il-1)\nc\n\nd'
  expect(blockRanges(md.split('\n'))).toEqual([[0, 1], [2, 7], [8, 10], [11, 12]])
})

test('refSpans finds each reference where it stands, by the rules linkify uses', () => {
  const text = 'rebase onto #27, not `#3` or https://x.y/#4; see o/r#5 and #27'
  expect(refSpans(text, 'acme/app').map(s => [text.slice(s.start, s.end), s.ref.key])).toEqual([
    ['#27', 'acme/app#27'],
    ['o/r#5', 'o/r#5'],
    ['#27', 'acme/app#27'],
  ])
  expect(refSpans('#9 and a/b#1', '').map(s => s.ref.key)).toEqual(['a/b#1'])
})

test('a link Claude wrote to a GitHub issue or PR is a reference too, its text and address kept', () => {
  const pull = 'https://github.com/acme/app/pull/42'
  expect(linkify(`| [#7](${url(7)}) | [the fix](${pull}) |`, 'acme/app', r => ` <${r.label}>`)).toBe(
    `| **[#7](${url(7)})** <#7> | **[the fix](${pull})** <#42> |`,
  )
  // Bold of its own is not doubled.
  expect(linkify(`**[#7](${url(7)})** and **[#8](${url(8)}) too**`)).toBe(`**[#7](${url(7)})** and ****[#8](${url(8)})** too**`)
  expect(refsInMarkdown(`[#7](${url(7)}) #9 [x](${url(3, 'o/r')}) [#7](${url(7)})`, 'acme/app')).toEqual([
    { label: '#7', url: url(7), key: 'acme/app#7' },
    { label: '#9', url: url(9), key: 'acme/app#9' },
    { label: 'o/r#3', url: url(3, 'o/r'), key: 'o/r#3' },
  ])
  // Further than the issue itself, styled text, or another site: a link as written.
  for (const text of [`[note](${url(7)}#issuecomment-1)`, `[files](${pull}/files)`, `[\`#7\`](${url(7)})`, '[#7](https://gitlab.com/acme/app/issues/7)'])
    expect(linkify(text)).toBe(text)
})

test('tagLinks names a link by its reference when its text is not one', () => {
  const pull = 'https://github.com/acme/app/pull/42'
  const { text, tags } = tagLinks(linkify(`[the fix](${pull}) and [x](${url(3, 'o/r')}) and o/r#4`, 'acme/app'), 'acme/app')
  expect(text).toBe(`**[the fix](${pull}#il-0)** and **[x](${url(3, 'o/r')}#il-1)** and **[o/r#4](${url(4, 'o/r')}#il-2)**`)
  expect(tags).toEqual([
    { label: '#42', url: pull, key: 'acme/app#42' },
    { label: 'o/r#3', url: url(3, 'o/r'), key: 'o/r#3' },
    { label: 'o/r#4', url: url(4, 'o/r'), key: 'o/r#4' },
  ])
})
