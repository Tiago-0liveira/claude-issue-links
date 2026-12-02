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
