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
}

/** A label as GitHub shows it: its name and hex colour (no `#`). */
export type Label = { name: string; color?: string }

export type RateLimit = { cost: number; remaining: number; limit: number; resetAt: string }

const SAFE = /^[A-Za-z0-9_.-]+$/

export function buildQuery(repo: string, numbers: readonly number[]): string {
  const [owner = '', name = ''] = repo.split('/')
  if (!SAFE.test(owner) || !SAFE.test(name)) throw new Error(`not a repo: ${repo}`)
  const items = numbers
    .map(
      n => `n${n}: issueOrPullRequest(number: ${Math.trunc(n)}) {
      __typename
      ... on Issue { title state stateReason author { login } assignees(first: 3) { nodes { login } } labels(first: 6) { nodes { name color } } comments { totalCount } updatedAt }
      ... on PullRequest { title state isDraft author { login } reviewDecision additions deletions updatedAt labels(first: 6) { nodes { name color } } }
    }`,
    )
    .join('\n    ')
  return `query {
  rateLimit { cost remaining limit resetAt }
  repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) {
    ${items}
  }
}`
}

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
}

const REVIEW: Record<string, Info['review']> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes requested',
  REVIEW_REQUIRED: 'review required',
}

export function toInfo(node: Node | null | undefined): Info | null {
  if (!node || typeof node.title !== 'string') return null
  const isPr = node.__typename === 'PullRequest'
  const s = node.state ?? ''
  const state: State = isPr
    ? s === 'MERGED' ? 'merged' : s === 'CLOSED' ? 'closed' : node.isDraft ? 'draft' : 'open'
    : s === 'OPEN'
      ? 'open'
      : node.stateReason === 'NOT_PLANNED'
        ? 'not_planned'
        : node.stateReason === 'DUPLICATE'
          ? 'duplicate'
          : 'completed'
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
  return info
}

/**
 * gh prints the body even when it exits 1 on a GraphQL error (a number that
 * does not exist): read `data` whatever the exit code; no `data` is a failure.
 */
export function parseResponse(
  stdout: string,
  numbers: readonly number[],
): { infos: Map<number, Info | null>; rate?: RateLimit } {
  let body: { data?: { rateLimit?: RateLimit; repository?: Record<string, Node | null> | null } }
  try {
    body = JSON.parse(stdout)
  } catch {
    throw new Error('gh returned no JSON')
  }
  if (!body || typeof body !== 'object' || !body.data) throw new Error('gh returned no data')
  const repo = body.data.repository ?? {}
  const infos = new Map<number, Info | null>()
  for (const n of numbers) infos.set(n, toInfo(repo[`n${n}`]))
  return { infos, rate: body.data.rateLimit }
}
