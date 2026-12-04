import type { Info, Rel, State } from './github'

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

/** The card's fill by default: GitHub's dark-mode panel colour. */
export const CARD_BG = '#161b22'

/** A hex colour (`#rgb` or `#rrggbb`, the `#` optional) in lower case with its `#`; none when it is not one. */
export function hexOf(text: unknown): string | undefined {
  const hex = typeof text === 'string' ? text.trim().replace(/^#/, '').toLowerCase() : ''
  return /^([0-9a-f]{3}|[0-9a-f]{6})$/.test(hex) ? `#${hex}` : undefined
}

/** The card fill a setting names; empty or not a hex colour keeps the default. */
export const cardBgOf = (setting: unknown): string => hexOf(setting) ?? CARD_BG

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

/** A card cut to fit: its width and height in cells, every row one line; `blockers` go between the meta row and the labels. */
export type Fitted = Card & { header: string; pill: string; kind: string; gap: string; width: number; height: number; blockers: Line[] }

/** What `fitCard` may add: the repo `#N` items are in (others get `owner/repo#N`), the blocker rows, a width to take. */
export type FitOptions = { home?: string; blockers?: boolean; width?: number }

// Border and padding around the card's rows.
const FRAME = 4

/**
 * The card for a reference, at most `max` cells wide: as wide as its longest
 * row needs, the title, meta and labels cut so that no row wraps. Its height
 * is then exact, so it can be placed just above a word.
 */
export function fitCard(info: Info, label: string, max: number, now?: number, opts: FitOptions = {}): Fitted {
  const c = card(info, now)
  // "blocked by" first, then "blocks"; a list with nothing in it is left out.
  const lists = opts.blockers
    ? ([['blocked by', info.rel?.blockedBy], ['blocks', info.rel?.blocking]] as const).flatMap(([name, part]) =>
        part && part.total > 0 ? [{ name, items: part.items.map(r => itemSeg(r, opts.home ?? '')), total: part.total }] : [],
      )
    : []
  const header = `${iconOf(info)} ${label} `
  const pill = ` ${WORD[info.state].toUpperCase()} `
  const kind = info.kind === 'pr' ? '  pull request' : '  issue'
  const rowOf = (spans: { text: string }[], gap: number) => spans.reduce((n, s, i) => n + cells(s.text) + (i ? gap : 0), 0)
  const age = c.age ? `  ${c.age}` : ''
  const blockerRow = (l: (typeof lists)[number], room: number) => itemRow(l.name, BLOCKER_LABEL, l.items, l.total, room)
  const natural = Math.max(
    cells(header + pill + kind + age),
    Math.min(cells(c.title), 60),
    rowOf(c.meta, 2),
    rowOf(c.labels, 1),
    ...lists.map(l => lineCells(blockerRow(l, Infinity))),
  )
  const inner = Math.max(10, Math.min(opts.width ?? natural + FRAME, max) - FRAME)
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
    height: 3 + lists.length + (c.labels.length ? 1 : 0) + 2,
    blockers: lists.map(l => blockerRow(l, inner)),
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

// --- The hover stack: the card with its relations around it, in one frame ---

/** A run of a row in the stack: its text and look; `href` makes it a link. */
export type Seg = { text: string; color?: string; bg?: string; bold?: boolean; dim?: boolean; href?: string; isBorder?: true }
/** One row of a section, never wider than the section. */
export type Line = Seg[]

const lineCells = (l: Line) => l.reduce((n, s) => n + cells(s.text), 0)

/** `l` cut to at most `n` cells, `…` marking the cut. */
function cutLine(l: Line, n: number): Line {
  const out: Line = []
  let used = 0
  for (const s of l) {
    const w = cells(s.text)
    if (used + w <= n) {
      out.push(s)
      used += w
      continue
    }
    if (n - used > 0) out.push({ ...s, text: cutCells(s.text, n - used) })
    break
  }
  return out
}

/** Done, closed, merged, not planned or duplicate: no longer open, so drawn dim. */
export const isDone = (state: State) => state !== 'open' && state !== 'draft'

/** `#N`, or `owner/repo#N` when it is not in `home`. */
export const relLabel = (r: { repo: string; number: number }, home: string) => (r.repo === home ? `#${r.number}` : `${r.repo}#${r.number}`)

/** Its GitHub page: /issues/N, which GitHub redirects to /pull/N for a PR, as the mod's other links. */
export const relUrl = (r: { repo: string; number: number }) => `https://github.com/${r.repo}/issues/${r.number}`

/**
 * A related item as a link: its icon and number in its state colour, dim once
 * it is no longer open. One whose state is not known yet ("contributes to",
 * until its lookup lands) is grey with no icon.
 */
export function itemSeg(r: { repo: string; number: number; kind?: Rel['kind']; state?: State }, home: string): Seg {
  const label = relLabel(r, home)
  if (!r.kind || !r.state) return { text: label, color: INK.muted, href: relUrl(r) }
  return { text: `${iconOf({ kind: r.kind, state: r.state })} ${label}`, color: COLOR[r.state], bold: true, href: relUrl(r), ...(isDone(r.state) ? { dim: true } : {}) }
}

// "blocked by" and "blocks" line up: the longer label's width.
const BLOCKER_LABEL = 10

/**
 * A label padded to `pad` cells, then items a space apart, as many as fit in
 * `inner` cells, then `+k` for the rest of `total` (which counts the items
 * the query did not fetch too).
 */
export function itemRow(label: string, pad: number, items: Seg[], total: number, inner: number): Line {
  const head: Seg = { text: label.padEnd(pad), color: INK.muted }
  const rest = (k: number): Seg[] => (total > k ? [{ text: ` +${total - k}`, color: INK.muted }] : [])
  const row = (k: number): Line => [head, ...items.slice(0, k).flatMap(s => [{ text: ' ' }, s]), ...rest(k)]
  for (let k = items.length; k >= 0; k--) if (lineCells(row(k)) <= inner) return row(k)
  return cutLine(row(0), inner)
}

/** Sub-issues done as a bar: a cell each up to 10, else 10 cells rounded down, so it is full only when all are done. */
export function progress(completed: number, total: number): { filled: string; hollow: string } {
  const n = Math.min(total, 10)
  const done = Math.max(0, Math.min(completed, total))
  const filled = total <= 10 ? done : Math.floor((done * 10) / total)
  return { filled: '▰'.repeat(filled), hollow: '▱'.repeat(n - filled) }
}

/** A related item with its title: `<icon> #N title`, all dim once it is done. */
function titled(r: Rel, home: string): Line {
  const item = itemSeg(r, home)
  return [item, { text: ` ${r.title}`, color: INK.title, ...(item.dim ? { dim: true } : {}) }]
}

/** Which parts of the stack are shown (the settings); the card always is. */
export type Parts = { parent: boolean; blockers: boolean; subIssues: boolean; links: boolean }

/** The sections of a stack, each as its rows, and the widths of its two columns (borders included). */
export type Sections = {
  parent?: Line[]
  card: Line[]
  /** How many of the card's rows are blocker rows. */
  blockers: number
  side?: Line[]
  links?: Line[]
  mainWidth: number
  sideWidth: number
}

/** A reference as a stack takes it: its label, page and `owner/repo#n` key. */
export type StackRef = { label: string; url: string; key: string }

export type StackOptions = {
  /** The widest the card may be. */
  max: number
  parts: Parts
  /** What is known of another reference (for "contributes to", looked up apart). */
  known: (key: string) => Info | undefined
  now?: number
  /** A width every section takes, for the one-column layout. */
  width?: number
  /** A stack for the card alone too, when nothing else shows (its outline drawn as text, so the fill reaches it). */
  isAlwaysFramed?: boolean
}

// The side column's width, borders included.
const SIDE_MIN = 24
const SIDE_MAX = 44

/** A card's rows as a section's: the top row, the title (a link), who and how, the blocker rows, the labels. */
export function cardLines(c: Fitted, info: Info, url: string): Line[] {
  const color = COLOR[info.state]
  const top: Line = [
    { text: c.header, color, bold: true },
    { text: c.pill, color: INK.pillText, bg: color, bold: true },
    ...(c.kind ? [{ text: c.kind, color: INK.muted }] : []),
    ...(c.age ? [{ text: c.gap + c.age, color: INK.muted }] : []),
  ]
  const meta: Line = c.meta.flatMap((m, j) => [...(j > 0 ? [{ text: '  ', color: INK.muted }] : []), { text: m.text, color: m.color, ...(m.bold ? { bold: true } : {}) }])
  const labels: Line = c.labels.flatMap((l, j) => [...(j > 0 ? [{ text: ' ' }] : []), { text: l.text, color: l.fg, bg: l.bg }])
  return [top, [{ text: c.title, color: INK.title, bold: true, href: url }], meta, ...c.blockers, ...(labels.length ? [labels] : [])]
}

/**
 * The stack's sections for a reference, as `parts` allows: parent, card (with
 * its blocker rows), sub-issues, links. The main column is the card's width
 * (given room for the blocker rows); parent and links are cut to it. The side
 * column is as wide as its rows need, from 24 to 44.
 */
export function sectionsOf(info: Info, ref: StackRef, o: StackOptions): Sections {
  const home = ref.key.split('#')[0] ?? ''
  const rel = info.rel ?? {}
  const fitted = fitCard(info, ref.label, o.max, o.now, { home, blockers: o.parts.blockers, width: o.width })
  const inner = fitted.width - FRAME
  const out: Sections = { card: cardLines(fitted, info, ref.url), blockers: fitted.blockers.length, mainWidth: fitted.width, sideWidth: 0 }

  if (o.parts.parent && rel.parent) out.parent = [cutLine([{ text: 'parent  ', color: INK.muted }, ...titled(rel.parent, home)], inner)]

  const subs = rel.subIssues
  if (o.parts.subIssues && subs && subs.total > 0) {
    const bar = progress(subs.completed, subs.total)
    const rows: Line[] = [
      [
        { text: 'sub-issues', color: INK.muted },
        { text: ` ${subs.completed}/${subs.total} `, color: INK.title },
        { text: bar.filled, color: COLOR.merged },
        { text: bar.hollow, color: INK.muted },
      ],
      ...subs.items.map(r => titled(r, home)),
      ...(subs.total > subs.items.length ? [[{ text: `+${subs.total - subs.items.length} more`, color: INK.muted }]] : []),
    ]
    const natural = Math.max(...rows.map(lineCells)) + FRAME
    out.sideWidth = o.width ?? Math.max(SIDE_MIN, Math.min(SIDE_MAX, natural))
    out.side = rows.map(l => cutLine(l, out.sideWidth - FRAME))
  }

  if (o.parts.links) {
    const stated = (r: { repo: string; number: number }) => {
      const known = o.known(`${r.repo}#${r.number}`)
      return itemSeg(known ? { ...r, kind: known.kind, state: known.state } : r, home)
    }
    const lists: [string, Seg[]][] =
      info.kind === 'pr'
        ? [
            ['closes', (rel.closes ?? []).map(r => itemSeg(r, home))],
            ['contributes to', (rel.contributesTo ?? []).map(stated)],
          ]
        : [['closed by', (rel.closedBy ?? []).map(r => itemSeg(r, home))]]
    const rows = lists.filter(([, items]) => items.length > 0)
    // Labels line up, then two spaces before the first item.
    const pad = Math.max(0, ...rows.map(([name]) => name.length)) + 1
    if (rows.length) out.links = rows.map(([name, items]) => itemRow(name, pad, items, items.length, inner))
  }
  return out
}

/** Whether a stack has anything beyond the card; without, today's card is drawn. */
export const hasSections = (s: Sections) => Boolean(s.parent || s.side || s.links || s.blockers > 0)

/** Where the stack goes, from the reference at column `col`: the main column at `x`, the side column at `sideX`. */
export type Placement = { side: 'right' | 'left' | 'shifted' | 'below' | 'none'; x: number; sideX?: number; left: number; width: number }

/**
 * Where a stack goes in a window `columns` wide, keeping `edge` cells free on
 * the right: the card where `placeAbove` puts it with the sub-issues (`s`
 * wide, 0 for none) on its right, else on its left, else the two moved left
 * together, else one column under each other. Side by side the shared border
 * counts once.
 */
export function placeStack(col: number, columns: number, wm: number, s: number, edge: number): Placement {
  const room = columns - edge
  const at = (width: number) => Math.max(0, Math.min(col, room - width))
  const x0 = at(wm)
  if (s <= 0) return { side: 'none', x: x0, left: x0, width: wm }
  const both = wm + s - 1
  if (x0 + both <= room) return { side: 'right', x: x0, sideX: x0 + wm - 1, left: x0, width: both }
  if (x0 - (s - 1) >= 0) return { side: 'left', x: x0, sideX: x0 - (s - 1), left: x0 - (s - 1), width: both }
  if (both <= room) {
    const x = at(both)
    return { side: 'shifted', x, sideX: x + wm - 1, left: x, width: both }
  }
  const width = Math.min(Math.max(wm, s), room)
  const x = at(width)
  return { side: 'below', x, left: x, width }
}

/** A section's outline, its border cells included (`x2`, `y2` too), and its rows. */
export type Section = { x1: number; y1: number; x2: number; y2: number; lines: Line[] }

/** What a row paints: runs of cells from column `x`; the cells between them stay see-through. */
export type Run = { x: number; segs: Seg[] }
export type Frame = { width: number; height: number; rows: Run[][] }

// Where a border cell's lines go; its glyph follows from them.
const UP = 1
const DOWN = 2
const LEFT = 4
const RIGHT = 8
const GLYPH: Record<number, string> = {
  [UP | DOWN]: '│',
  [LEFT | RIGHT]: '─',
  [DOWN | RIGHT]: '╭',
  [DOWN | LEFT]: '╮',
  [UP | RIGHT]: '╰',
  [UP | LEFT]: '╯',
  [UP | DOWN | RIGHT]: '├',
  [UP | DOWN | LEFT]: '┤',
  [DOWN | LEFT | RIGHT]: '┬',
  [UP | LEFT | RIGHT]: '┴',
  [UP | DOWN | LEFT | RIGHT]: '┼',
}

/**
 * Sections drawn in one outline of `color`, as text: Ink's borders can't drop
 * one side. Each section's outline marks where its border cells' lines go;
 * where outlines meet, the lines join (├ ┤ ┬ ┴ ┼), so sections share their
 * borders. Each row is the runs of cells the sections cover, padded by a
 * cell each side as the card is.
 */
export function frameOf(sections: Section[], color: string): Frame {
  const width = Math.max(0, ...sections.map(s => s.x2 + 1))
  const height = Math.max(0, ...sections.map(s => s.y2 + 1))
  const lines = Array.from({ length: height }, () => new Array<number>(width).fill(0))
  const mark = (x: number, y: number, d: number) => {
    const row = lines[y]
    if (row) row[x] = (row[x] ?? 0) | d
  }
  for (const s of sections) {
    for (let x = s.x1; x <= s.x2; x++)
      for (const y of [s.y1, s.y2]) mark(x, y, (x > s.x1 ? LEFT : 0) | (x < s.x2 ? RIGHT : 0))
    for (let y = s.y1; y <= s.y2; y++)
      for (const x of [s.x1, s.x2]) mark(x, y, (y > s.y1 ? UP : 0) | (y < s.y2 ? DOWN : 0))
  }
  const rows: Run[][] = []
  for (let y = 0; y < height; y++) {
    const runs: Run[] = []
    let run: Run | undefined
    let onBorder = false
    const add = (x: number, seg: Seg, isBorder = false) => {
      const into = run ?? { x, segs: [] }
      if (!run) runs.push((run = into))
      const last = into.segs.at(-1)
      // Border cells next to each other make one run of text.
      if (last && isBorder && onBorder) last.text += seg.text
      else into.segs.push(seg)
      onBorder = isBorder
    }
    for (let x = 0; x < width; x++) {
      const d = lines[y]?.[x] ?? 0
      if (d) {
        add(x, { text: GLYPH[d] ?? '┼', color, isBorder: true }, true)
        continue
      }
      const s = sections.find(s => y > s.y1 && y < s.y2 && x > s.x1 && x < s.x2)
      if (!s) {
        run = undefined
        onBorder = false
        continue
      }
      // The section's row: a cell of padding, the row, filler, a cell of padding.
      const inner = s.x2 - s.x1 - 3
      const line = cutLine(s.lines[y - s.y1 - 1] ?? [], inner)
      add(x, { text: ' ' })
      for (const seg of line) add(x, seg)
      add(x, { text: ' '.repeat(inner - lineCells(line) + 1) })
      x = s.x2 - 1
    }
    rows.push(runs)
  }
  return { width, height, rows }
}

/** A frame as plain text, a space for each see-through cell. */
export function plain(f: Frame): string[] {
  return f.rows.map(runs => {
    let out = ''
    for (const r of runs) out = out.padEnd(r.x) + r.segs.map(g => g.text).join('')
    return out.padEnd(f.width)
  })
}

/** A stack laid out: its frame, where it goes, and its top (the row above the reference is -1). */
export type Stack = { frame: Frame; place: Placement; top: number }

/**
 * The hover stack of a reference at column `col` of a window `columns` wide:
 * parent on top of the card, sub-issues beside it (right, else left, else
 * the two moved left, else under the card), links under it, in one frame of
 * its state colour that ends on the row above the reference. Undefined when
 * there is nothing but the card, which is then drawn as today.
 */
export function stackOf(info: Info, ref: StackRef, o: StackOptions & { col: number; columns: number; edge: number }): Stack | undefined {
  let s = sectionsOf(info, ref, o)
  if (!hasSections(s) && !o.isAlwaysFramed) return undefined
  const place = placeStack(o.col, o.columns, s.mainWidth, s.sideWidth, o.edge)
  // One column: every section takes the widest one's width.
  if (place.side === 'below') s = sectionsOf(info, ref, { ...o, width: place.width })
  const rows = (lines: Line[] | undefined) => lines?.length ?? 0
  const sections: Section[] = []
  const mainX = place.side === 'left' ? place.x - place.left : 0
  const mainX2 = mainX + (place.side === 'below' ? place.width : s.mainWidth) - 1
  let y = 0
  const stackUp = (lines: Line[] | undefined, x1: number, x2: number) => {
    if (!lines) return
    sections.push({ x1, y1: y, x2, y2: y + rows(lines) + 1, lines })
    y += rows(lines) + 1
  }
  stackUp(s.parent, mainX, mainX2)
  const cardTop = y
  stackUp(s.card, mainX, mainX2)
  if (place.side === 'below') stackUp(s.side, mainX, mainX2)
  stackUp(s.links, mainX, mainX2)
  if (s.side && place.side !== 'below') {
    const x1 = (place.sideX ?? 0) - place.left
    // The side column's top border is level with the card's.
    sections.push({ x1, y1: cardTop, x2: x1 + s.sideWidth - 1, y2: cardTop + rows(s.side) + 1, lines: s.side })
  }
  const frame = frameOf(sections, COLOR[info.state])
  return { frame, place, top: -frame.height }
}
