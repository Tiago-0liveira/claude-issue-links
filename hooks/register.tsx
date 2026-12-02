import type { BoxProps, EngineInterface, Register, RenderNode, ResolveInput } from 'claude-code'
import { createEnhancer, dayOf, type Enhancer, type Io } from './enhancer'
import type { Info } from './github'
import { drawable, type Drawn, type Piece, type Word } from './inline'
import { blockRanges, findRefs, linkify, questionText, refsInMarkdown, repoOfRemote, tagLinks, tagOf, type Ref } from './linkify'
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
  return { text: linked, shown, infos }
}

/** The card of one reference: state, kind, title, author and more, labels. */
function cardBox($: EngineInterface, e: ResolveInput, ref: Ref, info: Info, place: Partial<BoxProps>) {
  const { Box, Text, Link } = $.ui.resolve(e)
  const c = card(info)
  return (
    <Box
      {...place}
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
  )
}

/** The message as drawn, then a row of coloured badges, each a link revealing a card on hover. */
function drawBadges($: EngineInterface, e: ResolveInput, drawn: RenderNode, shown: Shown[]) {
  const { Box, Text, Link } = $.ui.resolve(e)
  return (
    <Box flexDirection="column">
      {drawn}
      <Box flexDirection="row" flexWrap="wrap" marginLeft={2}>
        {shown.map(({ ref, info }, i) => {
          const rows = 3 + (card(info).labels.length ? 1 : 0)
          return (
            <Box key={`ref${i}`} marginRight={2}>
              <Text>
                <Link href={ref.url}>
                  <Text color={COLOR[info.state]}>{`${iconOf(info)} ${ref.label} ${WORD[info.state]}`}</Text>
                </Link>
              </Text>
              {cardBox($, e, ref, info, { position: 'absolute', top: -(rows + 2), left: 0, display: 'none', hover: { display: 'flex' } })}
            </Box>
          )
        })}
      </Box>
    </Box>
  )
}

/** Which reference's card is open: the message it is in and the sighting. */
type Open = { requestId: string; id: number } | undefined

type Infos = Map<string, Info | null | undefined>
type Reply = ResolveInput & { requestId: string; props: { isFirstOfReply: boolean } }

/** Props with the absent ones left out, so none reaches the surface as undefined. */
const only = <T extends object>(props: T): T =>
  Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined && v !== false)) as T

/**
 * One word of a block the mod draws. A word holding a known reference is a
 * keyed Box: hovering it reveals the reference's card above the word.
 */
function drawWord($: EngineInterface, e: ResolveInput, w: Word, tags: Ref[], infos: Infos, bold: boolean) {
  const { Box, Text, Link } = $.ui.resolve(e)
  const refOf = (p: Piece) => (p.tag === undefined ? undefined : tags[p.tag])
  const infoOf = (p: Piece) => {
    const r = refOf(p)
    return r ? (infos.get(r.key) ?? undefined) : undefined
  }
  const piece = (p: Piece) => {
    const info = infoOf(p)
    const isRef = p.tag !== undefined
    const styled = (
      <Text
        {...only({
          bold: bold || p.bold === true || isRef,
          italic: p.italic === true,
          strikethrough: p.strike === true,
          color: info ? COLOR[info.state] : p.code ? 'permission' : undefined,
        })}
      >
        {p.icon ? `${p.text} ${p.icon}` : p.text}
      </Text>
    )
    const href = refOf(p)?.url ?? p.href
    return href ? <Link href={href}>{styled}</Link> : styled
  }
  const ref = w.find(p => p.tag !== undefined && infoOf(p))
  const words = (
    <Text>
      {w.map(piece)}
      {' '}
    </Text>
  )
  const r = ref ? refOf(ref) : undefined
  const info = ref ? infoOf(ref) : undefined
  if (!ref || !r || !info) return words
  const rows = 3 + (card(info).labels.length ? 1 : 0)
  return (
    <Box key={`il-h${ref.tag}`}>
      {words}
      {cardBox($, e, r, info, { position: 'absolute', top: -(rows + 2), left: 0, display: 'none', hover: { display: 'flex' } })}
    </Box>
  )
}

/** A paragraph, heading or flat list, drawn word by word so the words wrap. */
function drawBlock($: EngineInterface, e: ResolveInput, d: Drawn, tags: Ref[], infos: Infos) {
  const { Box, Text } = $.ui.resolve(e)
  const row = (ws: Word[], bold: boolean) => (
    <Box flexDirection="row" flexWrap="wrap" flexShrink={1}>
      {ws.map(w => drawWord($, e, w, tags, infos, bold))}
    </Box>
  )
  if (d.kind === 'quote') {
    return (
      <Box flexDirection="row">
        <Box width={1} flexShrink={0} marginRight={1} backgroundColor={INK.muted} />
        <Box flexDirection="column" flexShrink={1}>
          {drawBlock($, e, d.inner, tags, infos)}
        </Box>
      </Box>
    )
  }
  if (d.kind === 'table') {
    const line = (l: string, m: string, r: string) => <Text dimColor>{l + d.widths.map(w => '─'.repeat(w + 2)).join(m) + r}</Text>
    const tr = (cs: Word[][], bold: boolean) => (
      <Box flexDirection="row">
        {cs.map((c, i) => (
          <Box flexDirection="row">
            <Text dimColor>{'│ '}</Text>
            <Box width={(d.widths[i] ?? 0) + 1} flexShrink={0}>
              {row(c, bold)}
            </Box>
          </Box>
        ))}
        <Text dimColor>{'│'}</Text>
      </Box>
    )
    return (
      <Box flexDirection="column">
        {line('┌', '┬', '┐')}
        {tr(d.header, true)}
        {line('├', '┼', '┤')}
        {d.rows.map(r => tr(r, false))}
        {line('└', '┴', '┘')}
      </Box>
    )
  }
  if (d.kind !== 'list') return row(d.words, d.kind === 'heading')
  return (
    <Box flexDirection="column">
      {d.items.map(it => (
        <Box flexDirection="row" marginLeft={it.depth * 2}>
          <Box flexShrink={0} marginRight={1}>
            <Text>{it.marker}</Text>
          </Box>
          {row(it.words, false)}
        </Box>
      ))}
    </Box>
  )
}

/**
 * A reply drawn by the mod. Blocks with a known reference that the mod can
 * draw (paragraphs, headings, flat lists) are drawn word by word, each
 * reference revealing its card on hover. The rest stays markdown, whose
 * reference links answer a plain click (ctrl/cmd-click still opens GitHub):
 * the clicked one's card floats over the block after the one holding it.
 */
function drawReply($: EngineInterface, e: Reply, text: string, tags: Ref[], infos: Infos, open: Open) {
  const { Box, Text, Markdown } = $.ui.resolve(e)
  const lines = text.split('\n')
  const openId = open?.requestId === e.requestId ? open.id : undefined
  const known = (id: number) => {
    const r = tags[id]
    return r ? (infos.get(r.key) ?? undefined) : undefined
  }

  // Blocks in order; neighbouring markdown blocks share one Markdown, except
  // around the one holding the open card.
  type Seg = { from: number; to: number; drawn?: Drawn; isOpen: boolean }
  const segs: Seg[] = []
  for (const [from, to] of blockRanges(lines)) {
    const ids = [...lines.slice(from, to).join('\n').matchAll(/#il-(\d+)\)/g)].map(m => Number(m[1]))
    const drawn = ids.some(id => known(id)) ? drawable(lines.slice(from, to)) : undefined
    const isOpen = !drawn && openId !== undefined && ids.includes(openId)
    const last = segs.at(-1)
    if (!drawn && !isOpen && last && !last.drawn && !last.isOpen) last.to = to
    else segs.push({ from, to, drawn, isOpen })
  }

  const openRef = openId === undefined ? undefined : tags[openId]
  const openInfo = openId === undefined ? undefined : known(openId)
  const clickCard = (place: Partial<BoxProps>) => (openRef && openInfo ? cardBox($, e, openRef, openInfo, place) : null)

  return (
    <Box flexDirection="row">
      <Box width={2} flexShrink={0}>
        <Text>{e.props.isFirstOfReply ? '⏺' : ' '}</Text>
      </Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
        {segs.map((seg, i) => (
          <Box flexDirection="column" marginTop={i ? 1 : 0}>
            {seg.drawn ? (
              drawBlock($, e, seg.drawn, tags, infos)
            ) : (
              <Markdown key={`il-md${i}`} text={lines.slice(seg.from, seg.to).join('\n')} onLinkPress={() => {}} />
            )}
            {segs[i - 1]?.isOpen ? clickCard({ position: 'absolute', top: 0, left: 0 }) : null}
          </Box>
        ))}
        {segs.at(-1)?.isOpen ? clickCard({}) : null}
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
  // The card a click opened (experiment, click-cards branch); one at a time.
  let open: Open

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
    if (!isEnhanced || e.props.isSummary || p.shown.length === 0) {
      const drawn = await next({ ...e, props: { ...e.props, text: p.text } })
      return p.shown.length ? drawBadges($, e, drawn, p.shown) : drawn
    }
    const { text, tags } = tagLinks(p.text)
    return drawBadges($, e, drawReply($, e, text, tags, p.infos, open), p.shown)
  })

  // A plain click on a reference link in a reply: opens its card there, or
  // closes it when it is the one open.
  on('ui.press', { component: 'AssistantMessage' }, ($, e, next) => {
    const id = e.element.startsWith('il-') && e.link ? tagOf(e.link.href) : undefined
    if (id === undefined) return next(e)
    open = open?.requestId === e.requestId && open.id === id ? undefined : { requestId: e.requestId, id }
    $.ui.invalidate('ui.render')
    return next(e)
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
