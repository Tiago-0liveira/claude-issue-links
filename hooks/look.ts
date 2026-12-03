import type { Info, State } from './github'

// GitHub's own icons, from the Nerd Font octicons: one glyph says the type
// and the state, as on github.com.
const PR_ICON: Partial<Record<State, string>> = {
  open: '\uf407', // git-pull-request
  draft: '\uf4dd', // git-pull-request-draft
  merged: '\uf419', // git-merge
  closed: '\uf4dc', // git-pull-request-closed
}
const ISSUE_ICON: Partial<Record<State, string>> = {
  open: '\uf41b', // issue-opened
  completed: '\uf41d', // issue-closed
  closed: '\uf41d',
  not_planned: '\uf52a', // skip
  duplicate: '\uf52a',
}

export function iconOf(info: Pick<Info, 'kind' | 'state'>): string {
  return (info.kind === 'pr' ? PR_ICON[info.state] : ISSUE_ICON[info.state]) ?? (info.kind === 'pr' ? '\uf407' : '\uf41b')
}

/** The card's fill: GitHub's dark-mode panel colour. */
export const CARD_BG = '#161b22'

// GitHub's own state colours.
export const COLOR: Record<State, string> = {
  open: '#3fb950',
  draft: '#8b949e',
  merged: '#a371f7',
  completed: '#a371f7',
  closed: '#f85149',
  not_planned: '#8b949e',
  duplicate: '#8b949e',
}

export const WORD: Record<State, string> = {
  open: 'open',
  draft: 'draft',
  merged: 'merged',
  completed: 'done',
  closed: 'closed',
  not_planned: 'not planned',
  duplicate: 'duplicate',
}

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Text colours on the card (GitHub dark). */
export const INK = { title: '#e6edf3', muted: '#8b949e', author: '#58a6ff', add: '#3fb950', del: '#f85149', pillText: '#0d1117' }

const REVIEW: Record<NonNullable<Info['review']>, { text: string; color: string }> = {
  approved: { text: '✓ approved', color: '#3fb950' },
  'changes requested': { text: '✗ changes requested', color: '#f85149' },
  'review required': { text: '● review required', color: '#d29922' },
}

export type Span = { text: string; color: string; bold?: boolean }
export type Chip = { text: string; bg: string; fg: string }
export type Card = { title: string; meta: Span[]; labels: Chip[]; age?: string }

// Black or white text, whichever reads on the label's colour.
const fgOn = (hex: string) => {
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  return 0.299 * (r ?? 0) + 0.587 * (g ?? 0) + 0.114 * (b ?? 0) > 0.55 ? '#0d1117' : '#ffffff'
}

/** Time since `iso` at `now`, the short way: now, 5m, 3h, 2d, 1w, 2mon, 1y. */
export function ago(iso: string | undefined, now: number): string | undefined {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return undefined
  const min = Math.max(0, now - t) / 60_000
  const day = min / 1440
  if (min < 1) return 'now'
  if (min < 60) return `${Math.floor(min)}m`
  if (day < 1) return `${Math.floor(min / 60)}h`
  if (day < 7) return `${Math.floor(day)}d`
  if (day < 30) return `${Math.floor(day / 7)}w`
  if (day < 365) return `${Math.floor(day / 30)}mon`
  return `${Math.floor(day / 365)}y`
}

/**
 * What the hover card shows: title, who and how (coloured), when it last
 * changed (given `now`), labels as chips in their GitHub colours.
 */
export function card(info: Info, now?: number): Card {
  const meta: Span[] = [{ text: `@${info.author}`, color: INK.author, bold: true }]
  if (info.kind === 'pr') {
    if (info.review) meta.push(REVIEW[info.review])
    if (info.additions !== undefined) {
      meta.push({ text: `+${info.additions}`, color: INK.add }, { text: `−${info.deletions ?? 0}`, color: INK.del })
    }
  } else {
    if (info.assignees?.length) meta.push({ text: `→ ${info.assignees.map(a => `@${a}`).join(' ')}`, color: INK.author })
    meta.push({ text: `\uf41f ${info.comments ?? 0}`, color: INK.muted })
  }
  // A label cached by 0.2.0 is a bare name.
  const labels = (info.labels as (Info['labels'][number] | string)[]).slice(0, 4).map(l => {
    const { name, color } = typeof l === 'string' ? { name: l, color: undefined } : l
    const bg = color ? `#${color}` : '#30363d'
    return { text: ` ${cut(name, 20)} `, bg, fg: color ? fgOn(color) : INK.title }
  })
  const since = now === undefined ? undefined : ago(info.updatedAt, now)
  return { title: info.title, meta, labels, ...(since ? { age: since === 'now' ? 'just now' : `${since} ago` } : {}) }
}

/** A reference as a badge: the label, its icon after it as in the text, then the state. */
export const badgeText = (label: string, info: Info) => `${label} ${iconOf(info)} ${WORD[info.state]}`

/** Cells a string takes in the terminal: wide (CJK, emoji) characters take two. */
export function cells(s: string): number {
  let n = 0
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0
    const wide =
      (c >= 0x1100 && c <= 0x115f) ||
      (c >= 0x2e80 && c <= 0xa4cf) ||
      (c >= 0xac00 && c <= 0xd7a3) ||
      (c >= 0xf900 && c <= 0xfaff) ||
      (c >= 0xfe30 && c <= 0xfe4f) ||
      (c >= 0xff00 && c <= 0xff60) ||
      (c >= 0xffe0 && c <= 0xffe6) ||
      (c >= 0x1f300 && c <= 0x1faff)
    n += wide ? 2 : 1
  }
  return n
}

/** `s` cut to at most `n` cells, `…` marking the cut. */
export function cutCells(s: string, n: number): string {
  if (cells(s) <= n) return s
  let out = ''
  for (const ch of s) {
    if (cells(out + ch) > n - 1) break
    out += ch
  }
  return `${out}…`
}

/** A card cut to fit: its width and height in cells, every row one line. */
export type Fitted = Card & { header: string; pill: string; kind: string; gap: string; width: number; height: number }

// Border and padding around the card's rows.
const FRAME = 4

/**
 * The card for a reference, at most `max` cells wide: as wide as its longest
 * row needs, the title, meta and labels cut so that no row wraps. Its height
 * is then exact, so it can be placed just above a word.
 */
export function fitCard(info: Info, label: string, max: number, now?: number): Fitted {
  const c = card(info, now)
  const header = `${iconOf(info)} ${label} `
  const pill = ` ${WORD[info.state].toUpperCase()} `
  const kind = info.kind === 'pr' ? '  pull request' : '  issue'
  const rowOf = (spans: { text: string }[], gap: number) => spans.reduce((n, s, i) => n + cells(s.text) + (i ? gap : 0), 0)
  const age = c.age ? `  ${c.age}` : ''
  const natural = Math.max(cells(header + pill + kind + age), Math.min(cells(c.title), 60), rowOf(c.meta, 2), rowOf(c.labels, 1))
  const inner = Math.max(10, Math.min(natural, max - FRAME))
  const keep = <T extends { text: string }>(spans: T[], gap: number, cut: (s: T, room: number) => T | undefined) => {
    const out: T[] = []
    let used = 0
    for (const s of spans) {
      const room = inner - used - (out.length ? gap : 0)
      if (cells(s.text) <= room) out.push(s)
      else {
        const part = room > 2 ? cut(s, room) : undefined
        if (part) out.push(part)
        break
      }
      used += cells(s.text) + (out.length > 1 ? gap : 0)
    }
    return out
  }
  // The top row: header and pill, then the kind and the age on the right;
  // when it is too narrow the kind goes first, then the age.
  const fits = (...parts: string[]) => cells(parts.join('')) <= inner
  const top = fits(header, pill, kind, age) ? { kind, age } : fits(header, pill, age) ? { kind: '', age } : fits(header, pill, kind) ? { kind, age: '' } : { kind: '', age: '' }
  const shown = top.age.trimStart()
  return {
    header: fits(header, pill) ? header : cutCells(header, Math.max(1, inner - cells(pill))),
    pill,
    kind: top.kind,
    gap: ' '.repeat(Math.max(0, inner - cells(header + pill + top.kind + shown))),
    ...(shown ? { age: shown } : {}),
    title: cutCells(c.title, inner),
    meta: keep(c.meta, 2, (s, room) => ({ ...s, text: cutCells(s.text, room) })),
    labels: keep(c.labels, 1, () => undefined),
    width: inner + FRAME,
    height: 3 + (c.labels.length ? 1 : 0) + 2,
  }
}

/**
 * Offsets, from something at column `col`, of a card `width` x `height` shown
 * above it: its bottom border just above that row, moved left as far as needed
 * to keep `edge` cells free at the window's right edge (`columns` wide).
 */
export function placeAbove(col: number, columns: number, width: number, height: number, edge: number) {
  const x = Math.max(0, Math.min(col, columns - width - edge))
  return { top: -height, left: x - col }
}
