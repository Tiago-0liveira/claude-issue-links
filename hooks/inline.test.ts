import { expect, test } from 'claude-code/testing'
import { drawable, fitWidths, lineUp, piecesOf, words, wordsOf } from './inline'
import { linkify, tagLinks } from './linkify'

const REF = '[#42](https://github.com/o/r/issues/42#il-0)'

test('piecesOf reads styles, links and references, and keeps a state icon with its reference', () => {
  expect(piecesOf(`**PR ${REF} ** and \`a b\` *it* ~~x~~ [doc](https://x.y)`)).toEqual([
    { text: 'PR ', bold: true },
    { text: '#42', bold: true, href: 'https://github.com/o/r/issues/42#il-0', tag: 0, icon: '' },
    { text: ' and ' },
    { text: 'a b', code: true },
    { text: ' ' },
    { text: 'it', italic: true },
    { text: ' ' },
    { text: 'x', strike: true },
    { text: ' ' },
    { text: 'doc', href: 'https://x.y' },
  ])
})

test('wordsOf cuts at spaces, never inside a reference or a code span', () => {
  const words = wordsOf(piecesOf(`see (${REF} ), \`a b\``))
  expect(words.map(w => w.map(p => p.text).join(''))).toEqual(['see', '(#42),', 'a b'])
})

test('drawable takes paragraphs, one-line headings and flat lists, not the rest', () => {
  expect(drawable(['one', 'two'])?.kind).toBe('para')
  expect(drawable(['## Title'])?.kind).toBe('heading')
  const list = drawable(['- a', '  more', '2. b'])
  expect(list?.kind === 'list' && list.items.map(i => [i.marker, i.words.length])).toEqual([['-', 3], ['2.', 1]])
  const nested = drawable(['- a', '  - b', '    1. c', '  - d', '- e'])
  expect(nested?.kind === 'list' && nested.items.map(i => i.depth)).toEqual([0, 1, 2, 1, 0])
  expect(drawable(['- a', '  ```', '  x', '  ```'])).toBeUndefined()
  const quote = drawable(['> a #1', '> b'])
  expect(quote?.kind === 'quote' && quote.inner.kind).toBe('para')
  expect(drawable(['> > nested'])).toBeUndefined()
  const t = drawable(['| Item | Ref |', '|---|:-:|', '| row one | #850 |'])
  expect(t?.kind === 'table' && t.widths).toEqual([7, 4])
  expect(drawable(['| a |', '| b |'])).toBeUndefined()
  expect(drawable(['| a | b |', '|---|---|', '| only one |'])).toBeUndefined()
  expect(drawable([`| ${'x'.repeat(130)} |`, '|---|'])).toBeUndefined()
  expect(drawable(['```', 'x', '```'])).toBeUndefined()
  const stack = drawable(['For #1', '- a', '  a. one', '  b. two', '- b'])
  expect(stack?.kind === 'stack' && stack.parts.map(p => p.kind)).toEqual(['para', 'list'])
  expect(drawable(['For #1', '- a', '  ```'])).toBeUndefined()
})

test('a line break in the source starts a new line, as the markdown renderer draws it', () => {
  const list = drawable(['- item', '  a. one', '  b. two'])
  const ws = list?.kind === 'list' ? (list.items[0]?.words ?? []) : []
  expect(lineUp(ws, 80).map(l => l.map(p => p.word.map(x => x.text).join('')).join(' '))).toEqual(['item', 'a. one', 'b. two'])
  const para = drawable(['first line', 'second'])
  expect(para?.kind === 'para' && lineUp(para.words, 80).length).toBe(2)
})

test('a reference at the edge of bold text leaves no stray markers', () => {
  const { text } = tagLinks(linkify('**#2375 can not land, #2348** closes', 'o/r', () => ' \uf41b'))
  const ws = words(text)
  expect(ws.flat().some(p => p.text.includes('*'))).toBe(false)
  expect(ws.flat().filter(p => p.tag !== undefined).map(p => [p.text, p.bold, p.icon])).toEqual([
    ['#2375', true, '\uf41b'],
    ['#2348', true, '\uf41b'],
  ])
  expect(ws.at(-1)?.map(p => [p.text, p.bold ?? false])).toEqual([['closes', false]])
})

test('lineUp wraps words at the width and says where each starts', () => {
  const ws = words('aa bbb cccc dd')
  expect(lineUp(ws, 7).map(l => l.map(p => [p.word.map(x => x.text).join(''), p.col]))).toEqual([
    [['aa', 0], ['bbb', 3]],
    [['cccc', 0], ['dd', 5]],
  ])
})

test('fitWidths keeps short columns and shares the rest among the long ones, none under its longest word', () => {
  expect(fitWidths([5, 20, 9], [5, 6, 4], 40)).toEqual([5, 20, 9])
  expect(fitWidths([5, 73, 24, 100], [5, 12, 8, 9], 168)).toEqual([5, 70, 24, 69])
  expect(fitWidths([5, 60, 60], [5, 30, 8], 50)).toEqual([5, 30, 15])
  expect(fitWidths([30, 30], [20, 20], 39)).toBeUndefined()
})

test('a table too wide for the window is drawn with its cells wrapped', () => {
  const long = 'Posting a worker shift moves the user to another team and nobody is told about it'
  const t = drawable(['| # | What | Size |', '|---|---|---|', `| #850 | ${long} | P1 · S |`, '| #9 | short | P3 |'], 50)
  expect(t?.kind === 'table' && t.widths).toEqual([4, 30, 6])
  const cell = t?.kind === 'table' ? (t.rows[0]?.[1] ?? []) : []
  const lines = lineUp(cell, 30)
  expect(lines.length).toBe(3)
  expect(lines.every(l => l.reduce((n, p) => Math.max(n, p.col + p.word.reduce((m, x) => m + x.text.length, 0)), 0) <= 30)).toBe(true)
})

test('a heading or paragraph with a list, quote or table right under it is drawn as one stack', () => {
  const kinds = (lines: string[]) => {
    const d = drawable(lines)
    return d?.kind === 'stack' ? d.parts.map(p => p.kind) : d?.kind
  }
  expect(kinds(['### Questions', '1. #171: what blocks it?', '2. #32'])).toEqual(['heading', 'list'])
  expect(kinds(['## Plan', 'For #1:', '- a', '- b'])).toEqual(['heading', 'para', 'list'])
  expect(kinds(['Draft comment:', '> T4 is merged: #1992', '> and #2052'])).toEqual(['para', 'quote'])
  expect(kinds(['The rows:', '| a | b |', '|---|---|', '| #1 | x |'])).toEqual(['para', 'table'])
  expect(kinds(['## Title', '```', 'code', '```'])).toBeUndefined()
  expect(kinds(['Text', '> quote', 'back to text'])).toBeUndefined()
})
