import type { BoxProps, EngineInterface, Register, RenderElement, RenderNode, ResolveInput } from 'claude-code'
import { createEnhancer, dayOf, type Enhancer, type Io } from './enhancer'
import type { Info } from './github'
import { drawable, lineUp, type Drawn, type Piece, type Word } from './inline'
import { blockRanges, findRefs, linkify, questionText, refsInMarkdown, repoOfRemote, tagLinks, tagOf, type Ref } from './linkify'
import { badgeText, CARD_BG, cells, COLOR, fitCard, iconOf, INK, placeAbove, WORD } from './look'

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
  remove: key => $.store.delete(key),
  keys: () => $.store.keys(),
  sleep: ms => $.clock.sleep(ms),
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

// When the message being drawn was prepared: cards show "updated 2d ago" from it.
let drawnAt: number | undefined

/** A message's text with its references linked (and marked), and the badges to draw; none when it has no reference. */
async function prepare($: EngineInterface, enhancer: Enhancer, isEnhanced: boolean, repo: string, text: string) {
  const refs = refsInMarkdown(text, repo)
  if (refs.length === 0) return undefined
  const infos = await known($, enhancer, isEnhanced, refs)
  if ([...infos.values()].some(Boolean)) drawnAt = await $.clock.now()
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

/** Which reference's card is open: the message it is in and the sighting. */
type Open = { requestId: string; id: number } | undefined

type Infos = Map<string, Info | null | undefined>
type Reply = ResolveInput & { requestId: string; props: { isFirstOfReply: boolean }; viewport?: { columns: number } }

// Cells kept free at the window's right edge, so a card never touches it.
const EDGE = 2
// Cards are never wider than this.
const CARD_MAX = 64

/** Props with the absent ones left out, so none reaches the surface as undefined. */
const only = <T extends object>(props: T): T =>
  Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined && v !== false)) as T

/** Where a word sits: its column in the conversation, and the conversation's width. */
type At = { col: number; columns: number }

/** The place of a card shown above something at `at.col` (see `placeAbove`). */
const above = (at: At, width: number, height: number): Partial<BoxProps> => ({ position: 'absolute', ...placeAbove(at.col, at.columns, width, height, EDGE) })

/** The card of one reference: state, kind, title, author and more, labels; every row one line. */
function cardBox($: EngineInterface, e: ResolveInput, ref: Ref, info: Info, place: Partial<BoxProps>, columns: number) {
  const { Box, Text, Link } = $.ui.resolve(e)
  const c = fitCard(info, ref.label, Math.min(CARD_MAX, columns - EDGE), drawnAt)
  return (
    <Box
      {...place}
      width={c.width}
      flexShrink={0}
      flexDirection="column"
      borderStyle="round"
      borderColor={COLOR[info.state]}
      paddingX={1}
      backgroundColor={CARD_BG}
    >
      <Text wrap="truncate">
        <Text bold color={COLOR[info.state]}>{c.header}</Text>
        <Text bold color={INK.pillText} backgroundColor={COLOR[info.state]}>{c.pill}</Text>
        {c.kind ? <Text color={INK.muted}>{c.kind}</Text> : null}
        {c.age ? <Text color={INK.muted}>{c.gap + c.age}</Text> : null}
      </Text>
      <Text wrap="truncate">
        <Link href={ref.url}>
          <Text bold color={INK.title}>{c.title}</Text>
        </Link>
      </Text>
      <Text wrap="truncate">
        {c.meta.flatMap((m, j) => [
          ...(j > 0 ? [<Text color={INK.muted}>{'  '}</Text>] : []),
          <Text color={m.color} bold={m.bold === true}>{m.text}</Text>,
        ])}
      </Text>
      {c.labels.length > 0 && (
        <Text wrap="truncate">
          {c.labels.flatMap((l, j) => [
            ...(j > 0 ? [<Text>{' '}</Text>] : []),
            <Text color={l.fg} backgroundColor={l.bg}>{l.text}</Text>,
          ])}
        </Text>
      )}
    </Box>
  )
}

/** The card a reference shows above `at`, for a hover (`reveal`) or always. */
function cardAbove($: EngineInterface, e: ResolveInput, ref: Ref, info: Info, at: At, reveal: boolean) {
  const c = fitCard(info, ref.label, Math.min(CARD_MAX, at.columns - EDGE), drawnAt)
  const place = above(at, c.width, c.height)
  return cardBox($, e, ref, info, reveal ? { ...place, display: 'none', hover: { display: 'flex' } } : place, at.columns)
}

/** The message as drawn, with its badges under it when it keeps any. */
function withBadges($: EngineInterface, e: ResolveInput & { viewport?: { columns: number } }, drawn: RenderElement, shown: Shown[]): RenderElement {
  return shown.length ? drawBadges($, e, drawn, shown) : drawn
}

/**
 * The message as drawn, then the badges, laid out in lines by the mod so
 * each one's column is known: a link each, revealing its card above it.
 */
function drawBadges($: EngineInterface, e: ResolveInput & { viewport?: { columns: number } }, drawn: RenderNode, shown: Shown[]) {
  const { Box, Text, Link } = $.ui.resolve(e)
  const columns = e.viewport?.columns ?? 80
  const LEFT = 2
  const GAP = 2
  const lines: { s: Shown; col: number; text: string }[][] = []
  let col = 0
  for (const s of shown) {
    const text = badgeText(s.ref.label, s.info)
    const line = lines.at(-1)
    if (!line || col + cells(text) > columns - LEFT - EDGE) {
      lines.push([{ s, col: 0, text }])
      col = cells(text) + GAP
    } else {
      line.push({ s, col, text })
      col += cells(text) + GAP
    }
  }
  return (
    <Box flexDirection="column">
      {drawn}
      {lines.map(line => (
        <Box flexDirection="row" marginLeft={LEFT}>
          {line.map(({ s, col: c, text }, i) => (
            <Box key={`ref${s.ref.key}`} marginRight={i < line.length - 1 ? GAP : 0}>
              <Text>
                <Link href={s.ref.url}>
                  <Text color={COLOR[s.info.state]}>{text}</Text>
                </Link>
              </Text>
              {cardAbove($, e, s.ref, s.info, { col: LEFT + c, columns }, true)}
            </Box>
          ))}
        </Box>
      ))}
    </Box>
  )
}

/**
 * One word of a block the mod draws. A word holding a known reference is a
 * keyed Box: hovering it reveals the reference's card above the word.
 */
function drawWord($: EngineInterface, e: ResolveInput, w: Word, tags: Ref[], infos: Infos, bold: boolean, at: At, isLast: boolean) {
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
      {isLast ? '' : ' '}
    </Text>
  )
  const r = ref ? refOf(ref) : undefined
  const info = ref ? infoOf(ref) : undefined
  if (!ref || !r || !info) return words
  return (
    <Box key={`il-h${ref.tag}`} flexShrink={0}>
      {words}
      {cardAbove($, e, r, info, at, true)}
    </Box>
  )
}

/** Words in lines `width` cells wide, the first starting at column `col`. */
function drawLines($: EngineInterface, e: ResolveInput, ws: Word[], tags: Ref[], infos: Infos, bold: boolean, col: number, width: number, columns: number) {
  const { Box } = $.ui.resolve(e)
  return (
    <Box flexDirection="column" flexShrink={0}>
      {lineUp(ws, Math.max(8, width)).map(line => (
        <Box flexDirection="row">
          {line.map((p, i) => drawWord($, e, p.word, tags, infos, bold, { col: col + p.col, columns }, i === line.length - 1))}
        </Box>
      ))}
    </Box>
  )
}

/** A block the mod draws, starting at column `col`, `width` cells wide. */
function drawBlock($: EngineInterface, e: ResolveInput, d: Drawn, tags: Ref[], infos: Infos, col: number, width: number, columns: number): RenderNode {
  const { Box, Text } = $.ui.resolve(e)
  if (d.kind === 'quote') {
    return (
      <Box flexDirection="row">
        <Box width={1} flexShrink={0} marginRight={1} backgroundColor={INK.muted} />
        <Box flexDirection="column">{drawBlock($, e, d.inner, tags, infos, col + 2, width - 2, columns)}</Box>
      </Box>
    )
  }
  if (d.kind === 'table') {
    const line = (l: string, m: string, r: string) => <Text dimColor>{l + d.widths.map(w => '─'.repeat(w + 2)).join(m) + r}</Text>
    const starts = d.widths.map((_, i) => col + 2 + d.widths.slice(0, i).reduce((n, w) => n + w + 3, 0))
    const tr = (cs: Word[][], bold: boolean) => (
      <Box flexDirection="row">
        {cs.map((c, i) => (
          <Box flexDirection="row">
            <Text dimColor>{'│ '}</Text>
            <Box width={(d.widths[i] ?? 0) + 1} flexShrink={0}>
              {drawLines($, e, c, tags, infos, bold, starts[i] ?? col, d.widths[i] ?? 0, columns)}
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
  if (d.kind === 'stack') return <Box flexDirection="column">{d.parts.map(p => drawBlock($, e, p, tags, infos, col, width, columns))}</Box>
  if (d.kind !== 'list') return drawLines($, e, d.words, tags, infos, d.kind === 'heading', col, width, columns)
  return (
    <Box flexDirection="column">
      {d.items.map(it => {
        const indent = it.depth * 2
        const mark = cells(it.marker) + 1
        return (
          <Box flexDirection="row" marginLeft={indent}>
            <Box flexShrink={0} width={mark}>
              <Text>{it.marker}</Text>
            </Box>
            {drawLines($, e, it.words, tags, infos, false, col + indent + mark, width - indent - mark, columns)}
          </Box>
        )
      })}
    </Box>
  )
}

/**
 * A reply drawn by the mod. Blocks with a known reference that the mod can
 * draw (paragraphs, headings, lists, quotes, tables) are laid out word by
 * word at the conversation's width, each reference revealing its card above
 * it, inside the window. The rest stays markdown, whose reference links
 * answer a plain click (ctrl/cmd-click still opens GitHub): the clicked one's
 * card opens under its block, pushing the rest down.
 */
function drawReply($: EngineInterface, e: Reply, text: string, tags: Ref[], infos: Infos, open: Open): { node: RenderElement; hovered: Set<string> } {
  const { Box, Text, Markdown } = $.ui.resolve(e)
  const columns = e.viewport?.columns ?? 80
  const COL = 2
  const width = columns - COL - EDGE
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
  const hovered = new Set<string>()
  for (const [from, to] of blockRanges(lines)) {
    const ids = [...lines.slice(from, to).join('\n').matchAll(/#il-(\d+)\)/g)].map(m => Number(m[1]))
    const drawn = ids.some(id => known(id)) ? drawable(lines.slice(from, to), width) : undefined
    if (drawn) for (const id of ids) if (known(id) && tags[id]) hovered.add(tags[id].key)
    const isOpen = !drawn && openId !== undefined && ids.includes(openId)
    const last = segs.at(-1)
    if (!drawn && !isOpen && last && !last.drawn && !last.isOpen) last.to = to
    else segs.push({ from, to, drawn, isOpen })
  }

  const openRef = openId === undefined ? undefined : tags[openId]
  const openInfo = openId === undefined ? undefined : known(openId)
  const clickCard = (place: Partial<BoxProps>) => (openRef && openInfo ? cardBox($, e, openRef, openInfo, place, columns) : null)

  const node = (
    <Box flexDirection="row">
      <Box width={COL} flexShrink={0}>
        <Text>{e.props.isFirstOfReply ? '⏺' : ' '}</Text>
      </Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1}>
        {segs.map((seg, i) => (
          <Box flexDirection="column" marginTop={i ? 1 : 0}>
            {seg.drawn ? (
              drawBlock($, e, seg.drawn, tags, infos, COL, width, columns)
            ) : (
              <Markdown key={`il-md${i}`} text={lines.slice(seg.from, seg.to).join('\n')} onLinkPress={() => {}} />
            )}
            {seg.isOpen ? clickCard({ marginTop: 1 }) : null}
          </Box>
        ))}
      </Box>
    </Box>
  )
  return { node, hovered }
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
  const badges = options.badges === 'off' || options.badges === 'without hover' ? options.badges : 'all'
  /** The badges a message keeps under it, given which refs got a hover card in its text. */
  const badged = (shown: Shown[], hovered?: Set<string>) =>
    badges === 'off' ? [] : badges === 'without hover' && hovered ? shown.filter(s => !hovered.has(s.ref.key)) : shown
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
    // A 0.4 store moves to the shared layout. It runs at every start, as a 0.4
    // session still open writes its `stats` and `cache` again; one that fails
    // (the store busy) is retried at the next start and must not stop this one.
    await enhancer.migrate(ioOf($)).catch(() => {})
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
      return withBadges($, e, drawn, badged(p.shown))
    }
    const { text, tags } = tagLinks(p.text)
    const { node, hovered } = drawReply($, e, text, tags, p.infos, open)
    return withBadges($, e, node, badged(p.shown, hovered))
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
    return withBadges($, e, drawn, badged(p.shown))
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
                  {info ? badgeText(r.label, info) : r.label}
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
