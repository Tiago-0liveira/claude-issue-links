/** The repo the unit tests link bare references to. */
export const DEFAULT_REPO = 'acme/app'

/**
 * `owner/repo` of a GitHub remote URL (`https://github.com/o/r(.git)`,
 * `git@github.com:o/r(.git)`, `ssh://git@github.com/o/r`), else undefined.
 */
export function repoOfRemote(url: string | undefined): string | undefined {
  const m = /github\.com[:/]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec((url ?? '').trim())
  return m ? `${m[1]}/${m[2]}` : undefined
}

// Parts of markdown left as written: fenced blocks, inline code, existing
// links, and bare URLs (a `#123` there is a fragment, not a reference).
const KEEP = /(```[\s\S]*?(?:```|$)|`[^`\n]*`|\[[^\]\n]*\]\([^)\n]*\)|<https?:\/\/[^>\s]*>|https?:\/\/\S+)/

// `#1234` or `owner/repo#1234`, not inside a word, an HTML entity or a path.
const REF = /(?<![\w&#/.-])(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d{1,6})(?![\w-])/g

/** A reference: what was written, where it links, and its cache key `owner/repo#n`. */
export type Ref = { label: string; url: string; key: string }

const toRef = (label: string, repo: string | undefined, n: string, defaultRepo: string): Ref => {
  const r = repo ?? defaultRepo
  return { label, url: `https://github.com/${r}/issues/${Number(n)}`, key: `${r}#${Number(n)}` }
}

/**
 * Markdown with every reference outside code, links and URLs made a bold
 * link, `suffix(ref)` written after it (a state emoji, or nothing).
 */
export function linkify(text: string, defaultRepo = DEFAULT_REPO, suffix: (ref: Ref) => string = () => ''): string {
  return text
    .split(KEEP)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(REF, (label, repo: string | undefined, n: string) => {
            if (!repo && !defaultRepo) return label
            const ref = toRef(label, repo, n, defaultRepo)
            return `**[${label}](${ref.url})**${suffix(ref)}`
          }),
    )
    .join('')
}

// A ref with no repo (bare, and none known) is no ref.
const unique = (refs: Ref[]) => [...new Map(refs.filter(r => !r.key.startsWith('#')).map(r => [r.key, r])).values()]

/** The references `linkify` would link in markdown, first sighting first, once each. */
export function refsInMarkdown(text: string, defaultRepo = DEFAULT_REPO): Ref[] {
  const refs: Ref[] = []
  text.split(KEEP).forEach((part, i) => {
    if (i % 2 === 1) return
    for (const [label, repo, n = ''] of part.matchAll(REF)) refs.push(toRef(label, repo, n, defaultRepo))
  })
  return unique(refs)
}

/** Each reference `linkify` would link in markdown, with where it stands: `[start, end)` in UTF-16 units. */
export function refSpans(text: string, defaultRepo = DEFAULT_REPO): { start: number; end: number; ref: Ref }[] {
  const out: { start: number; end: number; ref: Ref }[] = []
  let at = 0
  text.split(KEEP).forEach((part, i) => {
    if (i % 2 === 0)
      for (const m of part.matchAll(REF)) {
        const [label, repo, n = ''] = m
        if (!repo && !defaultRepo) continue
        out.push({ start: at + m.index, end: at + m.index + label.length, ref: toRef(label, repo, n, defaultRepo) })
      }
    at += part.length
  })
  return out
}

/** The references in plain text (no markdown), first sighting first, once each. */
export function findRefs(text: string, defaultRepo = DEFAULT_REPO): Ref[] {
  const refs: Ref[] = []
  text.split(/(https?:\/\/\S+)/).forEach((part, i) => {
    if (i % 2 === 1) return
    for (const [label, repo, n = ''] of part.matchAll(REF)) refs.push(toRef(label, repo, n, defaultRepo))
  })
  return unique(refs)
}

/** Every string a question dialog draws: questions, headers, option labels, descriptions, previews. */
export function questionText(questions: unknown[]): string {
  const out: string[] = []
  const walk = (v: unknown) => {
    if (typeof v === 'string') out.push(v)
    else if (Array.isArray(v)) v.forEach(walk)
    else if (v && typeof v === 'object') {
      for (const k of ['question', 'header', 'options', 'label', 'description', 'preview'])
        walk((v as Record<string, unknown>)[k])
    }
  }
  walk(questions)
  return out.join('\n')
}

// A link `linkify` made: `**[label](https://github.com/owner/repo/issues/n)**`.
const LINKED = /\*\*\[([^\]\n]+)\]\((https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/(\d+))\)\*\*/g

/**
 * Linked markdown with each link's address made unique to its sighting
 * (`#il-<n>` after it, a fragment GitHub ignores), and the ref each `n` is.
 */
export function tagLinks(text: string): { text: string; tags: Ref[] } {
  const tags: Ref[] = []
  const out = text.replace(LINKED, (_, label: string, url: string, repo: string, n: string) => {
    tags.push({ label, url, key: `${repo}#${n}` })
    return `**[${label}](${url}#il-${tags.length - 1})**`
  })
  return { text: out, tags }
}

/** The sighting a pressed address names (`…#il-3` is 3), else undefined. */
export function tagOf(href: string): number | undefined {
  const m = /#il-(\d+)$/.exec(href)
  return m ? Number(m[1]) : undefined
}

/**
 * The top-level blocks of markdown, as [first line, line after the last]:
 * blocks end at blank lines outside fenced code.
 */
export function blockRanges(lines: string[]): [number, number][] {
  const blocks: [number, number][] = []
  let fence = false
  let start = -1
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    if (!fence && line.trim() === '') {
      if (start >= 0) blocks.push([start, i])
      start = -1
    } else if (start < 0) start = i
  })
  if (start >= 0) blocks.push([start, lines.length])
  return blocks
}
