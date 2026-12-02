import type { EngineInterface, Register, RenderNode, ResolveInput } from 'claude-code'
import { createEnhancer, dayOf, type Enhancer, type Io } from './enhancer'
import type { Info } from './github'
import { findRefs, linkify, questionText, refsInMarkdown, repoOfRemote, type Ref } from './linkify'
import { card, CARD_BG, COLOR, iconOf, INK, WORD } from './look'

// At most this many references get a link above a question (12 rows there)
// or a badge under a message.
const MAX_REFS = 20
// How often queued lookups are sent: references seen meanwhile share a query.
const FLUSH_MS = 750

/** The enhancer's reach into the world, through the calling hook's `$`. */
export const ioOf = ($: EngineInterface): Io => ({
  now: () => $.clock.now(),
  gh: query => $.process.run(['gh', 'api', 'graphql', '-f', `query=${query}`], { timeoutMs: 20_000 }),
  load: key => $.store.get(key),
  save: (key, value) => $.store.set(key, value),
  redraw: () => $.ui.invalidate('ui.render'),
})

/**
 * The state of each reference, when the enhancer is on: known (stale ones
 * included), `null` for a number GitHub does not have, absent while unknown.
 */
async function known($: EngineInterface, enhancer: Enhancer, isEnhanced: boolean, refs: Ref[]) {
  return isEnhanced && refs.length > 0
    ? await enhancer.peek(ioOf($), refs.map(r => r.key))
    : new Map<string, Info | null | undefined>()
}

/** The GitHub repo of the session's folder: git looks there and up its parents. */
async function detectRepo($: EngineInterface): Promise<string | undefined> {
  try {
    const ran = await $.process.run(['git', 'remote', 'get-url', 'origin'], { timeoutMs: 5_000 })
    return ran.exitCode === 0 ? repoOfRemote(ran.stdout) : undefined
  } catch {
    return undefined
  }
}

type Shown = { ref: Ref; info: Info }

/** A message's text with its references linked (and marked), and the badges to draw; none when it has no reference. */
async function prepare($: EngineInterface, enhancer: Enhancer, isEnhanced: boolean, repo: string, text: string) {
  const refs = refsInMarkdown(text, repo)
  if (refs.length === 0) return undefined
  const infos = await known($, enhancer, isEnhanced, refs)
  const linked = linkify(text, repo, ref => {
    const info = infos.get(ref.key)
    return info ? ` ${iconOf(info)}` : ''
  })
  const shown: Shown[] = refs.slice(0, MAX_REFS).flatMap(ref => {
    const info = infos.get(ref.key)
    return info ? [{ ref, info }] : []
  })
  return { text: linked, shown }
}

/** The message as drawn, then a row of coloured badges, each a link revealing a card on hover. */
function drawBadges($: EngineInterface, e: ResolveInput, drawn: RenderNode, shown: Shown[]) {
  const { Box, Text, Link } = $.ui.resolve(e)
  return (
    <Box flexDirection="column">
      {drawn}
      <Box flexDirection="row" flexWrap="wrap" marginLeft={2}>
        {shown.map(({ ref, info }, i) => {
          const c = card(info)
          const rows = 3 + (c.labels.length ? 1 : 0)
          return (
            <Box key={`ref${i}`} marginRight={2}>
              <Text>
                <Link href={ref.url}>
                  <Text color={COLOR[info.state]}>{`${iconOf(info)} ${ref.label} ${WORD[info.state]}`}</Text>
                </Link>
              </Text>
              <Box
                position="absolute"
                top={-(rows + 2)}
                left={0}
                display="none"
                hover={{ display: 'flex' }}
                flexDirection="column"
                borderStyle="round"
                borderColor={COLOR[info.state]}
                paddingX={1}
                backgroundColor={CARD_BG}
              >
                <Text>
                  <Text bold color={COLOR[info.state]}>{`${iconOf(info)} ${ref.label} `}</Text>
                  <Text bold color={INK.pillText} backgroundColor={COLOR[info.state]}>{` ${WORD[info.state].toUpperCase()} `}</Text>
                  <Text color={INK.muted}>{info.kind === 'pr' ? '  pull request' : '  issue'}</Text>
                </Text>
                <Text>
                  <Link href={ref.url}>
                    <Text bold color={INK.title}>{c.title}</Text>
                  </Link>
                </Text>
                <Text>
                  {c.meta.flatMap((m, j) => [
                    ...(j > 0 ? [<Text color={INK.muted}>{'  '}</Text>] : []),
                    <Text color={m.color} bold={m.bold === true}>{m.text}</Text>,
                  ])}
                </Text>
                {c.labels.length > 0 && (
                  <Text>
                    {c.labels.flatMap((l, j) => [
                      ...(j > 0 ? [<Text>{' '}</Text>] : []),
                      <Text color={l.fg} backgroundColor={l.bg}>{l.text}</Text>,
                    ])}
                  </Text>
                )}
              </Box>
            </Box>
          )
        })}
      </Box>
    </Box>
  )
}

// Every rewrite here changes only what is drawn: the stored message, what the
// model read and /copy keep the plain `#1234`. Links go to /issues/<n>, which
// GitHub redirects to /pull/<n> when the number is a PR.
export const register: Register = (on, options) => {
  // A bare #N points at the session folder's GitHub repo (found at
  // session.start), else at the fallback repo setting, else nowhere.
  const fallback = typeof options.defaultRepo === 'string' ? options.defaultRepo.trim() : ''
  let repo = fallback
  const isEnhanced = options.enhancer === true
  const minutes = typeof options.cacheMinutes === 'number' && options.cacheMinutes > 0 ? options.cacheMinutes : 5
  const enhancer = createEnhancer(minutes * 60_000)

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'issue-links',
      description: 'GitHub points the issue-links mod spent, and its cache ("clear" empties it)',
      argumentHint: '[clear]',
    })
    repo = (await detectRepo($)) ?? fallback
    if (isEnhanced) $.clock.every(FLUSH_MS, () => void enhancer.flush(ioOf($)))

    return next(e)
  })

  on('command.run', { command: 'issue-links' }, async ($, e) => {
    if (e.args.trim() === 'clear') {
      await enhancer.clear(ioOf($))
      return { text: 'Cache cleared.' }
    }
    return { text: `Repo for bare #N: ${repo || 'none (not in a GitHub repo, no fallback repo set)'}\n${await report(enhancer, ioOf($), isEnhanced, minutes)}` }
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const p = await prepare($, enhancer, isEnhanced, repo, e.props.text)
    if (!p) return next(e)
    const drawn = await next({ ...e, props: { ...e.props, text: p.text } })
    return p.shown.length ? drawBadges($, e, drawn, p.shown) : drawn
  })

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const p = await prepare($, enhancer, isEnhanced, repo, e.props.text)
    if (!p) return next(e)
    const drawn = await next({ ...e, props: { ...e.props, text: p.text } })
    return p.shown.length ? drawBadges($, e, drawn, p.shown) : drawn
  })

  // Question dialog: its text is drawn plain, so the links go in a row above
  // it, coloured by state; no hover there (the dialog refuses one).
  on('ui.render', { component: 'AskUserQuestion' }, async ($, e, next) => {
    const refs = findRefs(questionText(e.props.questions), repo).slice(0, MAX_REFS)
    if (refs.length === 0) return next(e)

    const infos = await known($, enhancer, isEnhanced, refs)
    const { Box, Text, Link } = $.ui.resolve(e)
    const dialog = await next(e)

    return (
      <Box flexDirection="column">
        <Text>
          <Text dimColor>Refs: </Text>
          {refs.flatMap((r, i) => {
            const info = infos.get(r.key)
            return [
              ...(i > 0 ? [<Text dimColor> · </Text>] : []),
              <Link href={r.url}>
                <Text bold color={info ? COLOR[info.state] : 'suggestion'}>
                  {info ? `${iconOf(info)} ${r.label} ${WORD[info.state]}` : r.label}
                </Text>
              </Link>,
            ]
          })}
        </Text>
        {dialog}
      </Box>
    )
  })
}

/** The `/issue-links` text: GitHub points this mod spent, its cache, GitHub's limit. */
export async function report(enhancer: Enhancer, io: Io, isEnhanced: boolean, minutes: number): Promise<string> {
  const { stats, now, cached, fresh } = await enhancer.snapshot(io)
  const day = (ms: number) => stats.days[dayOf(ms)] ?? { points: 0, queries: 0, refs: 0 }
  const week = [0, 1, 2, 3, 4, 5, 6].map(d => day(now - d * 86_400_000))
  const sum = (k: 'points' | 'queries' | 'refs') => week.reduce((a, t) => a + t[k], 0)
  const line = (name: string, t: { points: number; queries: number; refs: number }) =>
    `  ${name.padEnd(9)} ${String(t.points).padStart(5)} pts  ${String(t.queries).padStart(4)} queries  ${String(t.refs).padStart(5)} refs looked up`
  const out = [
    `Enhancer ${isEnhanced ? 'on' : 'off'}, cache ${minutes} min`,
    'GitHub GraphQL points spent by this mod:',
    line('today', day(now)),
    line('7 days', { points: sum('points'), queries: sum('queries'), refs: sum('refs') }),
    line('all time', stats.total),
    `Cache: ${cached} refs stored, ${fresh} fresh`,
  ]
  if (stats.rate) {
    const mins = Math.max(0, Math.round((Date.parse(stats.rate.resetAt) - now) / 60_000))
    out.push(`GitHub (whole account, at last query): ${stats.rate.remaining}/${stats.rate.limit} left, resets in ${mins} min`)
  }
  if (stats.lastError) out.push(`Last gh error (${dayOf(stats.lastError.at)}): ${stats.lastError.message}`)
  return out.join('\n')
}
