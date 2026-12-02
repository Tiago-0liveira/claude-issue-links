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
export type Card = { title: string; meta: Span[]; labels: Chip[] }

// Black or white text, whichever reads on the label's colour.
const fgOn = (hex: string) => {
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  return 0.299 * (r ?? 0) + 0.587 * (g ?? 0) + 0.114 * (b ?? 0) > 0.55 ? '#0d1117' : '#ffffff'
}

/** What the hover card shows: title, who and how (coloured), labels as chips in their GitHub colours. */
export function card(info: Info): Card {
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
  return { title: cut(info.title, 56), meta, labels }
}
