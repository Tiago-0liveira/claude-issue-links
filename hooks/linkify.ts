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

// A link Claude wrote straight to a GitHub issue or PR, `[#12](https://github.com/o/r/issues/12)`
// or `…/pull/12`: a reference as well. One whose label holds markdown of its
// own, or whose address goes further (a comment, the files tab), stays a link.
const WRITTEN = /^\[([^\]\n*`]+)\]\((https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:issues|pull)\/(\d{1,6}))\)$/

/** The reference a kept part of markdown is, when it is such a link; `label` is the reference's own name. */
function written(part: string, defaultRepo: string): { ref: Ref; text: string } | undefined {
  const m = WRITTEN.exec(part)
  if (!m) return undefined
  const [, text = '', url = '', repo = '', n = ''] = m
  return { text, ref: { label: repo === defaultRepo ? `#${Number(n)}` : `${repo}#${Number(n)}`, url, key: `${repo}#${Number(n)}` } }
}

/**
 * Markdown with every reference outside code, links and URLs made a bold
 * link, `suffix(ref)` written after it (a state emoji, or nothing). A link
 * already written to a GitHub issue or PR is made one the same way, keeping
 * its text and address.
 */
export function linkify(text: string, defaultRepo = DEFAULT_REPO, suffix: (ref: Ref) => string = () => ''): string {
  const parts = text.split(KEEP)
  const out: string[] = []
  parts.forEach((part, i) => {
    if (i % 2 === 0) {
      out.push(
        part.replace(REF, (label, repo: string | undefined, n: string) => {
          if (!repo && !defaultRepo) return label
          const ref = toRef(label, repo, n, defaultRepo)
          return `**[${label}](${ref.url})**${suffix(ref)}`
        }),
      )
      return
    }
    const w = written(part, defaultRepo)
    if (!w) return void out.push(part)
    // Bold of its own (`**[#12](…)**`) is dropped: the link is made bold here.
    const before = out.at(-1) ?? ''
    const after = parts[i + 1] ?? ''
    if (before.endsWith('**') && after.startsWith('**')) {
      out[out.length - 1] = before.slice(0, -2)
      parts[i + 1] = after.slice(2)
    }
    out.push(`**[${w.text}](${w.ref.url})**${suffix(w.ref)}`)
  })
  return out.join('')
}

// A ref with no repo (bare, and none known) is no ref.
const unique = (refs: Ref[]) => [...new Map(refs.filter(r => !r.key.startsWith('#')).map(r => [r.key, r])).values()]

/** The references `linkify` would link in markdown, first sighting first, once each. */
export function refsInMarkdown(text: string, defaultRepo = DEFAULT_REPO): Ref[] {
  const refs: Ref[] = []
  text.split(KEEP).forEach((part, i) => {
    if (i % 2 === 1) {
      const w = written(part, defaultRepo)
      if (w) refs.push(w.ref)
      return
    }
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

// A link `linkify` made: `**[label](https://github.com/owner/repo/issues/n)**`
// (`/pull/n` when Claude wrote it so).
const LINKED = /\*\*\[([^\]\n]+)\]\((https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:issues|pull)\/(\d+))\)\*\*/g

// What a reference is written as: `#12` or `owner/repo#12`.
const NAMED = /^(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#\d+$/

/**
 * Linked markdown with each link's address made unique to its sighting
 * (`#il-<n>` after it, a fragment GitHub ignores), and the ref each `n` is.
 * A link whose text is not the reference's name ("the tracking issue") is
 * named for its card as `home` would write it.
 */
export function tagLinks(text: string, home = ''): { text: string; tags: Ref[] } {
  const tags: Ref[] = []
  const out = text.replace(LINKED, (_, label: string, url: string, repo: string, n: string) => {
    const name = NAMED.test(label) ? label : repo === home ? `#${Number(n)}` : `${repo}#${Number(n)}`
    tags.push({ label: name, url, key: `${repo}#${Number(n)}` })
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
