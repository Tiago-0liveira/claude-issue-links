/** A run of inline markdown with one style; `tag` marks a reference link. */
export type Piece = {
  text: string
  bold?: boolean
  italic?: boolean
  code?: boolean
  strike?: boolean
  href?: string
  tag?: number
  icon?: string
}

/** A word: pieces with no space between them, wrapped as one. */
export type Word = Piece[]

/** A block the mod draws itself, so its references can each carry a hover card. */
export type Drawn =
  | { kind: 'para'; words: Word[] }
  | { kind: 'heading'; words: Word[] }
  | { kind: 'list'; items: { depth: number; marker: string; words: Word[] }[] }
  | { kind: 'quote'; inner: Drawn }
  | { kind: 'table'; header: Word[][]; rows: Word[][][]; widths: number[] }

type Style = Omit<Piece, 'text'>

// Link (a reference when its address ends `#il-<n>`), code span, bold,
// strikethrough, italic with * or _, bare URL.
const INLINE =
  /\[([^\]\n]+)\]\(([^)\s]+)\)|`([^`\n]+)`|\*\*(.+?)\*\*|~~(.+?)~~|(?<![\w*])\*([^*\s][^*]*?)\*(?![\w*])|(?<![\w_])_([^_\s][^_]*?)_(?![\w_])|(https?:\/\/[^\s<>()]+)/g

const ICON = /^ ([-])/

/** Inline markdown as styled pieces; a state icon after a reference joins it. */
export function piecesOf(src: string, style: Style = {}): Piece[] {
  const out: Piece[] = []
  let at = 0
  const plain = (text: string) => text && out.push({ ...style, text })
  for (const m of src.matchAll(INLINE)) {
    plain(src.slice(at, m.index))
    at = m.index + m[0].length
    const [, label, href, code, bold, strike, star, under, url] = m
    if (label !== undefined && href !== undefined) {
      const tag = /#il-(\d+)$/.exec(href)
      if (tag) out.push({ ...style, text: label, href, tag: Number(tag[1]) })
      else out.push(...piecesOf(label, { ...style, href }))
    } else if (code !== undefined) out.push({ ...style, text: code, code: true })
    else if (bold !== undefined) out.push(...piecesOf(bold, { ...style, bold: true }))
    else if (strike !== undefined) out.push(...piecesOf(strike, { ...style, strike: true }))
    else if (star !== undefined || under !== undefined) out.push(...piecesOf(star ?? under ?? '', { ...style, italic: true }))
    else if (url !== undefined) out.push({ ...style, text: url, href: url })
  }
  plain(src.slice(at))
  // `linkify` writes a reference's state icon after it: keep the two together.
  out.forEach((p, i) => {
    const next = out[i + 1]
    const m = p.tag !== undefined && next ? ICON.exec(next.text) : null
    if (m && next) {
      p.icon = m[1]
      next.text = next.text.slice(m[0].length)
    }
  })
  return out.filter(p => p.text !== '')
}

/** Pieces cut into words at spaces; a reference or code span is never cut. */
export function wordsOf(pieces: Piece[]): Word[] {
  const out: Word[] = []
  let cur: Word = []
  const end = () => {
    if (cur.length) out.push(cur)
    cur = []
  }
  for (const p of pieces) {
    if (p.tag !== undefined || p.code) {
      cur.push(p)
      continue
    }
    for (const part of p.text.split(/( +)/)) {
      if (part === '') continue
      if (part.trim() === '') end()
      else cur.push({ ...p, text: part })
    }
  }
  end()
  return out
}

const words = (src: string) => wordsOf(piecesOf(src))
const ITEM = /^([-*+]|\d{1,9}[.)]) +(.*)$/
// Lines that make a block something other than a paragraph.
const OTHER = /^\s*(>|\||#{1,6} |```|~~~|<)|^ {4}|^\s*([-*_] *){3,}$/

/** Columns a word takes, its trailing space left out. */
export function widthOf(w: Word): number {
  return w.reduce((n, p) => n + [...p.text].length + (p.icon ? 2 : 0), 0)
}

// Columns a cell takes: its words and the spaces between them.
const cellWidth = (ws: Word[]) => ws.reduce((n, w) => n + widthOf(w), 0) + Math.max(0, ws.length - 1)

// A table wider than this is left to the renderer, which knows the window.
const MAX_TABLE = 120
const SEP = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/

function cells(line: string): string[] {
  const parts = line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/)
  return parts.map(c => c.trim())
}

function table(lines: string[]): Drawn | undefined {
  if (lines.length < 2 || !lines.every(l => l.trim().startsWith('|')) || !SEP.test((lines[1] ?? '').trim())) return undefined
  const header = cells(lines[0] ?? '').map(words)
  const rows = lines.slice(2).map(l => cells(l).map(words))
  const cols = header.length
  if (rows.some(r => r.length !== cols)) return undefined
  const widths = header.map((_, c) => Math.max(cellWidth(header[c] ?? []), ...rows.map(r => cellWidth(r[c] ?? []))))
  if (widths.reduce((n, w) => n + w + 3, 1) > MAX_TABLE) return undefined
  return { kind: 'table', header, rows, widths }
}

/**
 * A block (its lines) the mod can draw itself: a paragraph, a one-line
 * heading, a list with no nesting, a quote of one of those, or a simple
 * table. Anything else (code, nested list, a wide table) is left to the
 * markdown renderer.
 */
export function drawable(lines: string[]): Drawn | undefined {
  const first = lines[0] ?? ''
  if (lines.every(l => /^\s*>/.test(l))) {
    const inner = drawable(lines.map(l => l.replace(/^\s*> ?/, '')))
    return inner && inner.kind !== 'quote' ? { kind: 'quote', inner } : undefined
  }
  if (first.trim().startsWith('|')) return table(lines)
  const heading = /^#{1,6} +(.*)$/.exec(first)
  if (heading && lines.length === 1) return { kind: 'heading', words: words(heading[1] ?? '') }
  if (ITEM.test(first)) {
    // Each item's depth comes from its indent against the open items' indents.
    const items: { depth: number; marker: string; src: string }[] = []
    const indents: number[] = []
    for (const line of lines) {
      const indent = (/^ */.exec(line)?.[0] ?? '').length
      const m = ITEM.exec(line.trim())
      const last = items.at(-1)
      if (m) {
        while (indents.length && (indents.at(-1) ?? 0) >= indent) indents.pop()
        indents.push(indent)
        items.push({ depth: indents.length - 1, marker: m[1] ?? '-', src: m[2] ?? '' })
      } else if (last && indent > 0 && !OTHER.test(line.trim())) last.src += ` ${line.trim()}`
      else return undefined
    }
    return {
      kind: 'list',
      items: items.map(it => ({ depth: it.depth, marker: /\d/.test(it.marker) ? it.marker : '-', words: words(it.src) })),
    }
  }
  if (lines.some(l => OTHER.test(l) || ITEM.test(l.trim()))) return undefined
  return { kind: 'para', words: words(lines.map(l => l.trim()).join(' ')) }
}
