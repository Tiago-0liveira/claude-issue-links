import type { BoxProps, EngineInterface, PromptAutocompleteSuggestion, PromptDecoration, Register, RenderElement, RenderNode, ResolveInput } from 'claude-code'
import { createEnhancer, dayOf, type Enhancer, type Io } from './enhancer'
import { capOf, type Info, type Rel } from './github'
import { drawable, lineUp, type Drawn, type Piece, type Word } from './inline'
import { blockRanges, findRefs, linkify, questionText, refsInMarkdown, refSpans, repoOfRemote, tagLinks, tagOf, type Ref } from './linkify'
import { badgeText, cardBgOf, CARD_BG, cells, hexOf, COLOR, cutCells, iconOf, INK, relLabel, stackOf, WORD, type Parts, type Seg, type Stack } from './look'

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
  if (!isEnhanced || refs.length === 0) return new Map<string, Info | null | undefined>()
  // What `#` suggests first: the refs this session drew.
  enhancer.saw(refs.map(r => r.key))
  return await enhancer.peek(ioOf($), refs.map(r => r.key))
}

/** The issues known PRs say they contribute to, peeked too: their state is not in the PR's answer. */
async function withContributed($: EngineInterface, enhancer: Enhancer, infos: Infos): Promise<Infos> {
  const more = [...infos.values()].flatMap(i => i?.rel?.contributesTo?.map(r => `${r.repo}#${r.number}`) ?? []).filter(k => !infos.has(k))
  if (more.length === 0) return infos
  return new Map([...infos, ...(await enhancer.peek(ioOf($), [...new Set(more)]))])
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
  const infos = await withContributed($, enhancer, await known($, enhancer, isEnhanced, refs))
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

// The cards' fill, from the settings (see `register`), and whether it
// reaches the border's cells too.
let cardBg = CARD_BG
let isBorderFilled = true

// Which parts of the stack the settings show (see `register`).
let parts: Parts = { parent: true, blockers: true, subIssues: true, links: true }

/**
 * The stack of a reference at `at`: its card with the parent, blockers,
 * sub-issues and links the settings show, laid out for that column; none when
 * there is nothing but the card. Every place that shows a card draws this.
 */
const stackFor = (ref: Ref, info: Info, infos: Infos, at: At): Stack =>
  stackOf(info, ref, {
    col: at.col,
    columns: at.columns,
    edge: EDGE,
    max: Math.min(CARD_MAX, at.columns - EDGE),
    parts,
    known: key => infos.get(key) ?? undefined,
    now: drawnAt,
    isAlwaysFramed: true,
  })!

/** One run of a stack's row: its look, and a link when it names an issue or PR. */
function segOf($: EngineInterface, e: ResolveInput, seg: Seg, fill?: string) {
  const { Text, Link } = $.ui.resolve(e)
  const text = (
    <Text {...only({ color: seg.color, backgroundColor: seg.bg ?? fill, bold: seg.bold === true, dimColor: seg.dim === true })}>{seg.text}</Text>
  )
  return seg.href ? <Link href={seg.href}>{text}</Link> : text
}

/**
 * A stack as drawn: one Box the size of its frame, holding a Box per run of
 * cells each row paints (`Run`), so the cells outside the sections stay see-through
 * (no fill, no spaces). The outline is text (see `frameOf`).
 */
function stackBox($: EngineInterface, e: ResolveInput, stack: Stack, place: Partial<BoxProps>) {
  const { Box, Text } = $.ui.resolve(e)
  return (
    <Box {...place} width={stack.frame.width} height={stack.frame.height} flexShrink={0}>
      {stack.frame.rows.flatMap((runs, y) =>
        runs.map(run => (
          <Box
            position="absolute"
            top={y}
            left={run.x}
            width={run.segs.reduce((n, g) => n + cells(g.text), 0)}
            height={1}
            {...(isBorderFilled ? { backgroundColor: cardBg } : {})}
          >
            <Text wrap="truncate">{run.segs.map(seg => segOf($, e, seg, isBorderFilled || seg.isBorder ? undefined : cardBg))}</Text>
          </Box>
        )),
      )}
    </Box>
  )
}

/** The stack (or card) a reference shows above `at`, for a hover (`reveal`) or always. */
function cardAbove($: EngineInterface, e: ResolveInput, ref: Ref, info: Info, infos: Infos, at: At, reveal: boolean) {
  const hidden = (place: Partial<BoxProps>): Partial<BoxProps> => (reveal ? { ...place, display: 'none', hover: { display: 'flex' } } : place)
  const stack = stackFor(ref, info, infos, at)
  // Its bottom line on the row above the reference, as the card's.
  return stackBox($, e, stack, hidden({ position: 'absolute', top: stack.top, left: stack.place.left - at.col }))
}

/** The stack (or card) a click opens under a block, in the flow: placed as from the block's first column. */
function cardUnder($: EngineInterface, e: ResolveInput, ref: Ref, info: Info, infos: Infos, columns: number, col: number) {
  const stack = stackFor(ref, info, infos, { col: 0, columns: columns - col })
  return stackBox($, e, stack, { marginTop: 1, marginLeft: stack.place.left })
}

/** The message as drawn, with its badges under it when it keeps any. */
function withBadges($: EngineInterface, e: ResolveInput & { viewport?: { columns: number } }, drawn: RenderElement, shown: Shown[], infos: Infos): RenderElement {
  return shown.length ? drawBadges($, e, drawn, shown, infos) : drawn
}

/**
 * The message as drawn, then the badges, laid out in lines by the mod so
 * each one's column is known: a link each, revealing its card above it.
 */
function drawBadges($: EngineInterface, e: ResolveInput & { viewport?: { columns: number } }, drawn: RenderNode, shown: Shown[], infos: Infos) {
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
              {cardAbove($, e, s.ref, s.info, infos, { col: LEFT + c, columns }, true)}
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
      {cardAbove($, e, r, info, infos, at, true)}
    </Box>
  )
}

/**
 * Words in lines `width` cells wide, the first starting at column `col`. A
 * paragraph is never laid out narrower than 8 cells; a table's cell is as
 * wide as its column (`least` 1), which holds its longest word.
 */
function drawLines($: EngineInterface, e: ResolveInput, ws: Word[], tags: Ref[], infos: Infos, bold: boolean, col: number, width: number, columns: number, least = 8) {
  const { Box } = $.ui.resolve(e)
  return (
    <Box flexDirection="column" flexShrink={0}>
      {lineUp(ws, Math.max(least, width)).map(line => (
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
    // A row is as tall as its tallest cell, and its borders run down all of it.
    const tall = (cs: Word[][]) => Math.max(1, ...cs.map((c, i) => lineUp(c, Math.max(1, d.widths[i] ?? 0)).length))
    const bar = (text: string, rows: number) => <Text dimColor>{Array.from({ length: rows }, () => text).join('\n')}</Text>
    const tr = (cs: Word[][], bold: boolean) => (
      <Box flexDirection="row">
        {cs.map((c, i) => (
          <Box flexDirection="row">
            {bar('│ ', tall(cs))}
            <Box width={(d.widths[i] ?? 0) + 1} flexShrink={0}>
              {drawLines($, e, c, tags, infos, bold, starts[i] ?? col, d.widths[i] ?? 0, columns, 1)}
            </Box>
          </Box>
        ))}
        {bar('│', tall(cs))}
      </Box>
    )
    // Rows of wrapped cells are told apart by a rule between them, as Claude Code draws them.
    const isWrapped = [d.header, ...d.rows].some(cs => tall(cs) > 1)
    return (
      <Box flexDirection="column">
        {line('┌', '┬', '┐')}
        {tr(d.header, true)}
        {line('├', '┼', '┤')}
        {d.rows.flatMap((r, i) => (isWrapped && i > 0 ? [line('├', '┼', '┤'), tr(r, false)] : [tr(r, false)]))}
        {line('└', '┴', '┘')}
      </Box>
    )
  }
  if (d.kind === 'stack') {
    // Claude Code leaves a line free under a heading.
    return (
      <Box flexDirection="column">
        {d.parts.map((p, i) => (
          <Box flexDirection="column" marginTop={d.parts[i - 1]?.kind === 'heading' ? 1 : 0}>
            {drawBlock($, e, p, tags, infos, col, width, columns)}
          </Box>
        ))}
      </Box>
    )
  }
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
  const clickCard = () => (openRef && openInfo ? cardUnder($, e, openRef, openInfo, infos, columns, COL) : null)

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
            {seg.isOpen ? clickCard() : null}
          </Box>
        ))}
      </Box>
    </Box>
  )
  return { node, hovered }
}

// The question dialog takes 12 rows above it, each text counted in rows of 40
// cells (39 cells are one row, 40 are two).
const QUESTION_ROWS = 12
const QUESTION_ROW = 40
// A reference's row is never longer than this.
const QUESTION_MAX = 119

/**
 * The cells each of `count` references may take above a question, when each
 * has a row to itself; none when there are too many for that.
 */
export function questionCap(count: number): number | undefined {
  const rows = Math.floor(QUESTION_ROWS / count)
  return rows < 1 ? undefined : Math.min(QUESTION_MAX, rows * QUESTION_ROW - 1)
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
  const enhancer = createEnhancer(minutes * 60_000, undefined, capOf(options.subIssueCap))
  cardBg = cardBgOf(options.cardBackground)
  isBorderFilled = options.fillBorder !== false
  // Each part of the stack has its own switch; off only hides it there: the
  // query still asks it, and # and #N/ still list it.
  parts = {
    parent: options.showParent !== false,
    blockers: options.showBlockers !== false,
    subIssues: options.showSubIssues !== false,
    links: options.showLinks !== false,
  }
  // The card a click opened (experiment, click-cards branch); one at a time.
  let open: Open
  // What the draft's paint and the `#` typeahead keep between calls.
  const draft: Draft = { enhancer, repo: () => repo, isPainted: false, isWaiting: false }
  const typeahead: Typeahead = { enhancer, repo: () => repo, branch: { at: -Infinity } }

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
    // A lookup landing also repaints the draft's refs that were waiting on it.
    if (isEnhanced) $.clock.every(FLUSH_MS, () => void enhancer.flush({ ...ioOf($), redraw: () => (ioOf($).redraw(), void draftLanded($, draft)) }))

    return next(e)
  })

  on('command.run', { command: 'issue-links' }, async ($, e) => {
    if (e.args.trim() === 'clear') {
      await enhancer.clear(ioOf($))
      return { text: 'Cache cleared.' }
    }
    return { text: `Repo for bare #N: ${repo || 'none (not in a GitHub repo, no fallback repo set)'}\n${await report(enhancer, ioOf($), isEnhanced, minutes)}` }
  })

  // Card background: a hex colour or empty (the default), stored as the fill
  // it draws, which applies at once.
  on('config.set', async ($, e, next) => {
    if (!/^issue-links(@[^.]*)?\.cardBackground$/.test(e.key)) return next(e)
    const typed = typeof e.value === 'string' ? e.value.trim() : ''
    const fill = typed ? hexOf(typed) : CARD_BG
    if (!fill) return { deny: `"${typed}" is not a hex colour: use #rgb or #rrggbb, such as #1e1e2e` }
    const result = await next({ ...e, value: fill })
    if (result.deny === undefined) cardBg = fill
    return result
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const p = await prepare($, enhancer, isEnhanced, repo, e.props.text)
    if (!p) return next(e)
    if (!isEnhanced || e.props.isSummary || p.shown.length === 0) {
      const drawn = await next({ ...e, props: { ...e.props, text: p.text } })
      return withBadges($, e, drawn, badged(p.shown), p.infos)
    }
    const { text, tags } = tagLinks(p.text, repo)
    const { node, hovered } = drawReply($, e, text, tags, p.infos, open)
    return withBadges($, e, node, badged(p.shown, hovered), p.infos)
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
    return withBadges($, e, drawn, badged(p.shown), p.infos)
  })

  // Question dialog: its text is drawn plain, and the dialog refuses anything
  // that shows on hover, so what a card would say stands above the question:
  // a row for each reference, coloured by state, with its title.
  on('ui.render', { component: 'AskUserQuestion' }, async ($, e, next) => {
    const refs = findRefs(questionText(e.props.questions), repo).slice(0, MAX_REFS)
    if (refs.length === 0) return next(e)

    const infos = await known($, enhancer, isEnhanced, refs)
    const { Box, Text, Link } = $.ui.resolve(e)
    const dialog = await next(e)
    const link = (r: Ref, text: string, info: Info | null | undefined) => (
      <Link href={r.url}>
        <Text bold color={info ? COLOR[info.state] : 'suggestion'}>
          {text}
        </Text>
      </Link>
    )
    const cap = questionCap(refs.length)
    // Each reference's row: its name and state, then as much of its title as its share of the rows holds.
    const rows = refs.map(r => {
      const info = infos.get(r.key)
      const head = info ? badgeText(r.label, info) : r.label
      const room = (cap ?? 0) - cells(head) - 2
      return { r, info, head, title: info && room >= 8 ? `  ${cutCells(info.title, room)}` : '' }
    })
    const taken = rows.reduce((n, x) => n + Math.floor(cells(x.head + x.title) / QUESTION_ROW) + 1, 0)

    // Too many for a row each, a name too long for one, or no title known: one row of links.
    if (cap === undefined || taken > QUESTION_ROWS || !rows.some(x => x.title)) {
      return (
        <Box flexDirection="column">
          <Text>
            <Text dimColor>Refs: </Text>
            {rows.flatMap(({ r, info, head }, i) => [...(i > 0 ? [<Text dimColor> · </Text>] : []), link(r, head, info)])}
          </Text>
          {dialog}
        </Box>
      )
    }
    return (
      <Box flexDirection="column">
        {rows.map(({ r, info, head, title }) => (
          <Text>
            {link(r, head, info)}
            {title ? <Text dimColor>{title}</Text> : null}
          </Text>
        ))}
        {dialog}
      </Box>
    )
  })

  // `#` suggests refs and `#N/` walks N's relations; refs in the draft take
  // their state colour. Both need gh, so both come with the enhancer. The
  // typeahead's rows are plain strings: the icon glyph shows, not its colour.
  if (!isEnhanced) return

  on('prompt.autocomplete', { token: /^#/ }, async ($, e, next) => {
    const base = await next(e)
    const mine = await typeaheadRows($, typeahead, e.token).catch(() => [])
    return { suggestions: [...base.suggestions, ...mine] }
  })

  on('prompt.edit', async ($, e, next) => {
    const r = await next(e)
    const decorations = await draftEdited($, draft, r.text)
    return decorations.length ? { ...r, decorations: [...(r.decorations ?? []), ...decorations] } : r
  })

  on('prompt.change', async ($, e, next) => {
    const r = await next(e)
    await draftChanged($, draft, e.text)
    return r
  })
}

// --- The draft: refs in the prompt box in their state colour ---

/**
 * The draft's paint: refs in the prompt box in their state colour, never
 * changing the draft. Each known ref is bold in its colour, its icon and
 * state word drawn after it, dim (virtual text, so what is sent is the plain
 * `#27`). A ref not known yet is peeked and painted once its lookup lands.
 *
 * An edit's answer carries the decorations for the text it leaves; a change
 * no edit carried (history, a fill) and a lookup landing paint with
 * `$.prompt.paint`. A lookup paints only the refs that edit's answer did not,
 * so no ref gets its word twice, and an edit takes back what was painted.
 */
type Draft = {
  enhancer: Enhancer
  repo: () => string
  /** The draft an edit's answer decorated, and the refs it did. */
  lastEdit?: { text: string; keys: Set<string> }
  isPainted: boolean
  /** Whether a ref in the draft waits on its lookup. */
  isWaiting: boolean
}

/** The decorations for `text`, by the ref they paint. */
async function decorate($: EngineInterface, d: Draft, text: string) {
  const spans = refSpans(text, d.repo())
  const infos = spans.length ? await d.enhancer.peek(ioOf($), [...new Set(spans.map(s => s.ref.key))]) : new Map<string, Info | null | undefined>()
  d.isWaiting = spans.some(s => infos.get(s.ref.key) === undefined)
  return spans.flatMap(({ start, end, ref }) => {
    const info = infos.get(ref.key)
    if (!info) return []
    const color = COLOR[info.state]
    const decorations: PromptDecoration[] = [
      { start, end, color, bold: true },
      { start: end, end, virtualText: ` ${iconOf(info)} ${WORD[info.state]}`, color, dimColor: true },
    ]
    return [{ key: ref.key, decorations }]
  })
}

/** Paints `text`, but the refs in `skip`; computed again from the box when the draft moved on meanwhile. */
async function paintDraft($: EngineInterface, d: Draft, text: string, skip?: Set<string>) {
  for (let tries = 0; tries < 2; tries++) {
    const decorations = (await decorate($, d, text)).flatMap(x => (skip?.has(x.key) ? [] : x.decorations))
    const painted = await $.prompt.paint({ text, decorations })
    if (painted.isPainted) {
      d.isPainted = decorations.length > 0
      return
    }
    if (!painted.text || painted.text === text) return
    text = painted.text
    skip = undefined
  }
}

/** The decorations an edit's answer carries for the text it leaves; what `paint` put there goes. */
async function draftEdited($: EngineInterface, d: Draft, text: string): Promise<PromptDecoration[]> {
  if (d.isPainted) {
    d.isPainted = false
    await $.prompt.paint({ decorations: [] }).catch(() => {})
  }
  const found = await decorate($, d, text)
  d.lastEdit = { text, keys: new Set(found.map(x => x.key)) }
  return found.flatMap(x => x.decorations)
}

/** A change no edit carried: the whole draft painted again. */
async function draftChanged($: EngineInterface, d: Draft, text: string) {
  d.lastEdit = undefined
  await paintDraft($, d, text).catch(() => {})
}

/** A lookup landed: the refs that waited on it, painted from the box as it reads now. */
async function draftLanded($: EngineInterface, d: Draft) {
  if (!d.isWaiting) return
  const box = await $.prompt.read().catch(() => undefined)
  if (!box) return
  await paintDraft($, d, box.text, d.lastEdit?.text === box.text ? d.lastEdit.keys : undefined).catch(() => {})
}

// --- `#` autocomplete ---

// The typeahead may wait this long for a lookup; after it, it answers with what it has.
const TYPEAHEAD_MS = 1_500
// `#` suggests at most this many rows; `#N/` lists all of N's relations.
const MAX_ROWS = 10
// The branch name is read again after this long.
const BRANCH_MS = 5_000

type Row = PromptAutocompleteSuggestion & { key: string; title?: string; number: number }

/** A row: what taking it writes (`#27`, or `owner/repo#27` in another repo), the icon and title, and why it is there. */
function rowOf(key: string, home: string, info: Pick<Info, 'kind' | 'state' | 'title'> | undefined, description: string): Row {
  const [repo = '', n = ''] = key.split('#')
  const text = relLabel({ repo, number: Number(n) }, home)
  return {
    key,
    number: Number(n),
    text,
    label: info ? `${text} ${iconOf(info)} ${cutCells(info.title, 50)}` : text,
    description,
    ...(info ? { title: info.title } : {}),
  }
}

/** Whether a row matches what follows `#`: digits the number's start, other text a word of the title. */
function matches(row: Row, query: string): boolean {
  if (!query) return true
  if (/^\d+$/.test(query)) return String(row.number).startsWith(query)
  const esc = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return row.title !== undefined && new RegExp(`(^|[^\\p{L}\\p{N}])${esc}`, 'iu').test(row.title)
}

/** What the plain typeahead row says of a relation, from the related item's side. */
const RELATION: { key: keyof NonNullable<Info['rel']>; of: string; walk: string }[] = [
  { key: 'parent', of: 'parent of', walk: 'parent' },
  { key: 'blockedBy', of: 'blocks', walk: 'blocked by' },
  { key: 'blocking', of: 'blocked by', walk: 'blocks' },
  { key: 'subIssues', of: 'sub-issue of', walk: 'sub-issue' },
  { key: 'closedBy', of: 'closes', walk: 'closed by' },
  { key: 'closes', of: 'closed by', walk: 'closes' },
  { key: 'contributesTo', of: 'contributed to by', walk: 'contributes to' },
]

/** An issue or PR's related items in the stack's order, each with the relation's place in RELATION. */
function relatedOf(rel: NonNullable<Info['rel']>): { item: Rel | { repo: string; number: number }; at: number }[] {
  return RELATION.flatMap((r, at) => {
    const v = rel[r.key]
    const items = !v ? [] : Array.isArray(v) ? v : 'items' in v ? v.items : [v]
    return items.map(item => ({ item, at }))
  })
}

/** What the `#` typeahead keeps between calls: the branch name as last read. */
type Typeahead = { enhancer: Enhancer; repo: () => string; branch: { at: number; name?: string } }

/** The checked-out branch, as git names it; none when detached or not a git folder. */
async function currentBranch($: EngineInterface, t: Typeahead, now: number) {
  if (now - t.branch.at < BRANCH_MS) return t.branch.name
  try {
    const ran = await $.process.run(['git', 'branch', '--show-current'], { timeoutMs: 5_000 })
    t.branch = { at: now, name: ran.exitCode === 0 ? ran.stdout.trim() || undefined : undefined }
  } catch {
    t.branch = { at: now }
  }
  return t.branch.name
}

/** `#`, `#<text>` and `#<digits>`: the branch PR, this session's refs, their relations, and a typed number. */
async function candidates($: EngineInterface, t: Typeahead, query: string, until: Promise<unknown>): Promise<Row[]> {
  const io = ioOf($)
  const home = t.repo()
  const rows: Row[] = []
  const seen = new Set<string>()
  const add = (r: Row) => {
    if (seen.has(r.key)) return
    seen.add(r.key)
    rows.push(r)
  }
  const name = await Promise.race([currentBranch($, t, await io.now()), until.then(() => undefined)])
  const pr = name ? await Promise.race([t.enhancer.branchPr(io, home, name), until.then(() => undefined)]) : undefined
  // The PR goes through the batched lookup: its title once known, its number until then.
  if (pr) {
    const key = `${home}#${pr}`
    add(rowOf(key, home, (await t.enhancer.settle(io, [key], until)).get(key) ?? undefined, 'this branch'))
  }
  const session = t.enhancer.recent()
  const infos = await t.enhancer.peek(io, session)
  for (const key of session) add(rowOf(key, home, infos.get(key) ?? undefined, 'in this session'))
  // Their relations: one row each, saying how it relates to which of them.
  const related = new Map<string, { info?: Pick<Info, 'kind' | 'state' | 'title'>; at: number; of: string[] }>()
  for (const key of session) {
    const rel = infos.get(key)?.rel
    if (!rel) continue
    const label = rowOf(key, home, undefined, '').text
    for (const { item, at } of relatedOf(rel)) {
      const k = `${item.repo}#${item.number}`
      if (seen.has(k)) continue
      const held = related.get(k)
      if (held && held.at === at) held.of.push(label)
      else if (!held) related.set(k, { info: 'title' in item ? item : undefined, at, of: [label] })
    }
  }
  for (const [k, r] of related) add(rowOf(k, home, r.info, `${RELATION[r.at]?.of} ${r.of.join(', ')}`))
  const out = rows.filter(r => matches(r, query))
  // A number typed in full that is none of these: looked up, first once known.
  if (/^\d+$/.test(query) && home && !seen.has(`${home}#${Number(query)}`)) {
    const key = `${home}#${Number(query)}`
    const info = (await t.enhancer.settle(io, [key], until)).get(key)
    if (info) out.unshift(rowOf(key, home, info, `${WORD[info.state]} ${info.kind === 'pr' ? 'PR' : 'issue'}`))
  }
  return out.slice(0, MAX_ROWS)
}

/** `#N/` and `#N/<text>`: N's relations in the stack's order, N looked up first if needed, and past the cap. */
async function walk($: EngineInterface, t: Typeahead, n: number, query: string, until: Promise<unknown>): Promise<Row[]> {
  const io = ioOf($)
  const home = t.repo()
  const key = `${home}#${n}`
  const info = (await t.enhancer.settle(io, [key], until)).get(key)
  const rel = info?.rel
  if (!rel) return []
  const past = (p: { total: number; items: Rel[] } | undefined) => (p ? p.total > p.items.length : false)
  const more = past(rel.subIssues) || past(rel.blockedBy) || past(rel.blocking) ? await Promise.race([t.enhancer.more(io, key), until.then(() => undefined)]) : undefined
  // Only the lists past the cap take the longer answer.
  const longer = <P extends { total: number; items: Rel[] }>(p: P | undefined, items: Rel[] | undefined) =>
    p && items && past(p) ? { ...p, items } : p
  const all = more
    ? { ...rel, subIssues: longer(rel.subIssues, more.subIssues), blockedBy: longer(rel.blockedBy, more.blockedBy), blocking: longer(rel.blocking, more.blocking) }
    : rel
  const items = relatedOf(all)
  // "Contributes to" items carry no state: what the cache knows of them.
  const known = await t.enhancer.peek(io, items.flatMap(({ item }) => ('title' in item ? [] : [`${item.repo}#${item.number}`])))
  return items
    .map(({ item, at }) => {
      const k = `${item.repo}#${item.number}`
      const info = 'title' in item ? item : (known.get(k) ?? undefined)
      const name = RELATION[at]?.walk ?? ''
      return rowOf(k, home, info, at === 0 || !info ? name : `${name} · ${WORD[info.state]}`)
    })
    .filter(r => matches(r, query))
}

/** The rows for a `#` token, within TYPEAHEAD_MS. */
async function typeaheadRows($: EngineInterface, t: Typeahead, token: string): Promise<PromptAutocompleteSuggestion[]> {
  if (!t.repo()) return []
  // The wait ends when the rows are in: no timer is left behind.
  const stop = typeof AbortController === 'function' ? new AbortController() : undefined
  const until = $.clock.sleep(TYPEAHEAD_MS, stop ? { signal: stop.signal } : undefined).catch(() => {})
  try {
    const m = /^#(\d+)\/(.*)$/.exec(token)
    const rows = m ? await walk($, t, Number(m[1]), m[2] ?? '', until) : await candidates($, t, token.slice(1), until)
    return rows.map(({ text, label, description }) => ({ text, ...(label ? { label } : {}), ...(description ? { description } : {}) }))
  } finally {
    stop?.abort()
  }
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
