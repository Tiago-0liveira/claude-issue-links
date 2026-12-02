import { expect, test } from 'claude-code/testing'
import { drawable, piecesOf, wordsOf } from './inline'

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
  expect(list?.kind === 'list' && list.items.map(i => [i.marker, i.words.length])).toEqual([['-', 2], ['2.', 1]])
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
})
