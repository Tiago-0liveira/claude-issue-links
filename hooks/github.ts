// One GraphQL query per repo for every number asked: GitHub prices it at
// about 1 point however many numbers it holds (up to CHUNK).
export const CHUNK = 50

export type State = 'open' | 'draft' | 'merged' | 'closed' | 'completed' | 'not_planned' | 'duplicate'

export type Info = {
  kind: 'pr' | 'issue'
  state: State
  title: string
  author: string
  labels: Label[]
  review?: 'approved' | 'changes requested' | 'review required'
  additions?: number
  deletions?: number
  comments?: number
  assignees?: string[]
  /** When it last changed, as GitHub gives it (ISO 8601). */
  updatedAt?: string
  /** Its parent, blockers, sub-issues and linked PRs; absent on entries cached by 0.5 and earlier. */
  rel?: Relations
}

/** Another issue or PR, as a relation names it: kept this small, as every `ref:` entry carries some. */
export type Rel = { repo: string; number: number; kind: 'pr' | 'issue'; state: State; title: string }

/** An issue or PR's neighbours; a part with nothing in it is left out. */
export type Relations = {
  parent?: Rel
  /** `items` in GitHub's own order (its sidebar's), at most the cap. */
  subIssues?: { total: number; completed: number; items: Rel[] }
  blockedBy?: { total: number; items: Rel[] }
  blocking?: { total: number; items: Rel[] }
  /** An issue: the PRs that close it. */
  closedBy?: Rel[]
  /** A PR: the issues it closes. */
  closes?: Rel[]
  /** A PR: what its body says it contributes to; their state is looked up apart. */
  contributesTo?: { repo: string; number: number }[]
}

/** A label as GitHub shows it: its name and hex colour (no `#`). */
export type Label = { name: string; color?: string }

export type RateLimit = { cost: number; remaining: number; limit: number; resetAt: string }

const SAFE = /^[A-Za-z0-9_.-]+$/

/** Sub-issues shown by default; the setting is clamped to 1..MAX_CAP, as past 20 a query starts to cost more. */
export const CAP = 8
const MAX_CAP = 20

export const capOf = (cap: unknown) =>
  typeof cap === 'number' && Number.isFinite(cap) ? Math.min(MAX_CAP, Math.max(1, Math.trunc(cap))) : CAP

// A related item: no list inside it (labels, assignees), which would multiply
// the query's cost (2 points to 6 at cap 8, measured).
const REL_ISSUE = 'number title state stateReason repository { nameWithOwner }'
const REL_PR = 'number title state isDraft repository { nameWithOwner }'

/** `repository(owner, name)` for a repo name that is safe to write into a query. */
function repoArgs(repo: string): string {
  const [owner = '', name = ''] = repo.split('/')
  if (!SAFE.test(owner) || !SAFE.test(name)) throw new Error(`not a repo: ${repo}`)
  return `repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)})`
}

export function buildQuery(repo: string, numbers: readonly number[], cap = CAP): string {
  const where = repoArgs(repo)
  const issueRels = [
    `parent { ${REL_ISSUE} }`,
    'subIssuesSummary { total completed }',
    `subIssues(first: ${capOf(cap)}) { nodes { ${REL_ISSUE} } }`,
    'issueDependenciesSummary { totalBlockedBy totalBlocking }',
    `blockedBy(first: 5) { nodes { ${REL_ISSUE} } }`,
    `blocking(first: 5) { nodes { ${REL_ISSUE} } }`,
    `closedByPullRequestsReferences(first: 5, includeClosedPrs: true) { nodes { ${REL_PR} } }`,
  ].join(' ')
  const items = numbers
    .map(
      n => `n${n}: issueOrPullRequest(number: ${Math.trunc(n)}) {
      __typename
      ... on Issue { title state stateReason author { login } assignees(first: 3) { nodes { login } } labels(first: 6) { nodes { name color } } comments { totalCount } updatedAt ${issueRels} }
      ... on PullRequest { title state isDraft author { login } reviewDecision additions deletions updatedAt labels(first: 6) { nodes { name color } } body closingIssuesReferences(first: 5) { nodes { ${REL_ISSUE} } } }
    }`,
    )
    .join('\n    ')
  return `query {
  rateLimit { cost remaining limit resetAt }
  ${where} {
    ${items}
  }
}`
}

/** The open PR of one branch: the first `#` suggestion. */
export function buildBranchQuery(repo: string, branch: string): string {
  return `query {
  rateLimit { cost remaining limit resetAt }
  ${repoArgs(repo)} {
    ref(qualifiedName: ${JSON.stringify(`refs/heads/${branch}`)}) { associatedPullRequests(first: 1, states: OPEN) { nodes { number } } }
  }
}`
}

/** One issue's sub-issues and blockers past what the main query's cap keeps, for `#N/`. */
export function buildMoreQuery(repo: string, n: number): string {
  return `query {
  rateLimit { cost remaining limit resetAt }
  ${repoArgs(repo)} {
    issue(number: ${Math.trunc(n)}) { subIssues(first: 50) { nodes { ${REL_ISSUE} } } blockedBy(first: 20) { nodes { ${REL_ISSUE} } } blocking(first: 20) { nodes { ${REL_ISSUE} } } }
  }
}`
}

type RelNode = {
  number?: number
  title?: string
  state?: string
  stateReason?: string | null
  isDraft?: boolean
  repository?: { nameWithOwner?: string } | null
}
type RelList = { nodes?: (RelNode | null)[] | null } | null

type Node = {
  __typename?: string
  title?: string
  state?: string
  stateReason?: string | null
  isDraft?: boolean
  reviewDecision?: string | null
  author?: { login?: string } | null
  assignees?: { nodes?: { login?: string }[] }
  labels?: { nodes?: { name?: string; color?: string }[] }
  comments?: { totalCount?: number }
  additions?: number
  deletions?: number
  updatedAt?: string
  body?: string | null
  parent?: RelNode | null
  subIssuesSummary?: { total?: number; completed?: number } | null
  subIssues?: RelList
  issueDependenciesSummary?: { totalBlockedBy?: number; totalBlocking?: number } | null
  blockedBy?: RelList
  blocking?: RelList
  closedByPullRequestsReferences?: RelList
  closingIssuesReferences?: RelList
}

const REVIEW: Record<string, Info['review']> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes requested',
  REVIEW_REQUIRED: 'review required',
}

/** An issue or PR's state as github.com shows it. */
function stateOf(isPr: boolean, node: { state?: string; stateReason?: string | null; isDraft?: boolean }): State {
  const s = node.state ?? ''
  return isPr
    ? s === 'MERGED' ? 'merged' : s === 'CLOSED' ? 'closed' : node.isDraft ? 'draft' : 'open'
    : s === 'OPEN'
      ? 'open'
      : node.stateReason === 'NOT_PLANNED'
        ? 'not_planned'
        : node.stateReason === 'DUPLICATE'
          ? 'duplicate'
          : 'completed'
}

/** The related items of a list, in GitHub's order; a node it could not read is left out. */
function relsOf(list: RelList | undefined, kind: Rel['kind']): Rel[] {
  return (list?.nodes ?? []).flatMap(n =>
    n && typeof n.number === 'number' && typeof n.title === 'string' && n.repository?.nameWithOwner
      ? [{ repo: n.repository.nameWithOwner, number: n.number, kind, state: stateOf(kind === 'pr', n), title: n.title }]
      : [],
  )
}

const REF = String.raw`(?:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?#\d+`
// "Contributes to #26, #30 and owner/repo#5", at a line's start (after a list
// or quote mark) or after a sentence's end; mid-sentence it is prose.
const CONTRIBUTES = new RegExp(
  String.raw`(?:^[ \t]*(?:[-*>][ \t]*)?|[.!?][ \t]+)contributes to:?[ \t]*(${REF}(?:(?:[ \t]*,[ \t]*(?:and[ \t]+)?|[ \t]+and[ \t]+|[ \t]+)${REF})*)`,
  'gim',
)

/** What a PR body says the PR contributes to, once each; a bare `#N` is in `repo`. */
export function contributesTo(body: string, repo: string): { repo: string; number: number }[] {
  const out = new Map<string, { repo: string; number: number }>()
  for (const m of body.matchAll(CONTRIBUTES))
    for (const [, r, n] of (m[1] ?? '').matchAll(/(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)/g)) {
      const ref = { repo: r ?? repo, number: Number(n) }
      out.set(`${ref.repo}#${ref.number}`, ref)
    }
  return [...out.values()]
}

/** The relations in a node; `{}` when it has none, which an entry cached by 0.5 (no `rel`) never says. */
function relationsOf(node: Node, isPr: boolean, repo: string | undefined): Relations {
  const rel: Relations = {}
  if (isPr) {
    const closes = relsOf(node.closingIssuesReferences, 'issue')
    if (closes.length) rel.closes = closes
    // A bare #N in the body is in the PR's own repo, the one asked.
    const home = repo ?? ''
    const closed = new Set(closes.map(r => `${r.repo}#${r.number}`))
    const more = typeof node.body === 'string' && home ? contributesTo(node.body, home).filter(r => !closed.has(`${r.repo}#${r.number}`)) : []
    if (more.length) rel.contributesTo = more
    return rel
  }
  const parent = relsOf({ nodes: [node.parent ?? null] }, 'issue')[0]
  if (parent) rel.parent = parent
  const total = node.subIssuesSummary?.total ?? 0
  if (total > 0) rel.subIssues = { total, completed: node.subIssuesSummary?.completed ?? 0, items: relsOf(node.subIssues, 'issue') }
  const deps = node.issueDependenciesSummary
  if ((deps?.totalBlockedBy ?? 0) > 0) rel.blockedBy = { total: deps?.totalBlockedBy ?? 0, items: relsOf(node.blockedBy, 'issue') }
  if ((deps?.totalBlocking ?? 0) > 0) rel.blocking = { total: deps?.totalBlocking ?? 0, items: relsOf(node.blocking, 'issue') }
  const closedBy = relsOf(node.closedByPullRequestsReferences, 'pr')
  if (closedBy.length) rel.closedBy = closedBy
  return rel
}

export function toInfo(node: Node | null | undefined, repo?: string): Info | null {
  if (!node || typeof node.title !== 'string') return null
  const isPr = node.__typename === 'PullRequest'
  const state = stateOf(isPr, node)
  const info: Info = {
    kind: isPr ? 'pr' : 'issue',
    state,
    title: node.title,
    author: node.author?.login ?? 'ghost',
    labels: (node.labels?.nodes ?? []).flatMap(l =>
      l.name ? [l.color && /^[0-9a-fA-F]{6}$/.test(l.color) ? { name: l.name, color: l.color } : { name: l.name }] : [],
    ),
  }
  if (typeof node.updatedAt === 'string') info.updatedAt = node.updatedAt
  if (isPr) {
    const review = REVIEW[node.reviewDecision ?? '']
    if (review) info.review = review
    if (typeof node.additions === 'number') info.additions = node.additions
    if (typeof node.deletions === 'number') info.deletions = node.deletions
  } else {
    info.comments = node.comments?.totalCount ?? 0
    info.assignees = (node.assignees?.nodes ?? []).map(a => a.login ?? '').filter(Boolean)
  }
  info.rel = relationsOf(node, isPr, repo)
  return info
}

/**
 * gh prints the body even when it exits 1 on a GraphQL error (a number that
 * does not exist): read `data` whatever the exit code; no `data` is a failure.
 */
export function parseResponse(
  stdout: string,
  numbers: readonly number[],
  repoName?: string,
): { infos: Map<number, Info | null>; rate?: RateLimit } {
  const data = dataOf<{ rateLimit?: RateLimit; repository?: Record<string, Node | null> | null }>(stdout)
  const repo = data.repository ?? {}
  const infos = new Map<number, Info | null>()
  for (const n of numbers) infos.set(n, toInfo(repo[`n${n}`], repoName))
  return { infos, rate: data.rateLimit }
}

/** A gh answer's `data`, read whatever the exit code (see `parseResponse`). */
function dataOf<T>(stdout: string): T {
  let body: { data?: T }
  try {
    body = JSON.parse(stdout)
  } catch {
    throw new Error('gh returned no JSON')
  }
  if (!body || typeof body !== 'object' || !body.data) throw new Error('gh returned no data')
  return body.data
}

/** The branch's open PR, or null for none (or no such branch on GitHub). */
export function parseBranch(stdout: string): { number: number | null; rate?: RateLimit } {
  const data = dataOf<{ rateLimit?: RateLimit; repository?: { ref?: { associatedPullRequests?: { nodes?: { number?: number }[] } } | null } | null }>(stdout)
  const n = data.repository?.ref?.associatedPullRequests?.nodes?.[0]?.number
  return { number: typeof n === 'number' ? n : null, rate: data.rateLimit }
}

/** What `#N/` lists past the cap; undefined when N is no issue. */
export type More = { subIssues: Rel[]; blockedBy: Rel[]; blocking: Rel[] }

export function parseMore(stdout: string): { more?: More; rate?: RateLimit } {
  const data = dataOf<{ rateLimit?: RateLimit; repository?: { issue?: Pick<Node, 'subIssues' | 'blockedBy' | 'blocking'> | null } | null }>(stdout)
  const issue = data.repository?.issue
  if (!issue) return { rate: data.rateLimit }
  return {
    more: { subIssues: relsOf(issue.subIssues, 'issue'), blockedBy: relsOf(issue.blockedBy, 'issue'), blocking: relsOf(issue.blocking, 'issue') },
    rate: data.rateLimit,
  }
}
