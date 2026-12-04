# claude-issue-links

**Your GitHub issues and PRs, live in the Claude Code chat.**

Claude says `#39`. You see whether #39 is open, merged or closed, and hovering it tells you what it actually is, with no trip to the browser.

```
/plugin install issue-links --marketplace Tiago-0liveira/claude-issue-links
```

<p align="center"><img src="assets/hero.png" width="334" alt="A Claude reply with references coloured by state, and the hover card of merged PR #33"></p>

## What you get

**Every `#N` becomes a link in its state colour, with GitHub's own icon:** green for open, purple for merged or done, red for closed, and grey for a draft, not planned or duplicate. Cmd-click opens it. A link Claude wrote itself to an issue or PR (`[#12](https://github.com/…/issues/12)`) gets the same.

**Hover a reference for its card**, right where it sits in the text. The card shows the state, the title, the author, `+/−` lines or assignees and comments, and the labels in their GitHub colours. It opens above the reference and stays inside the window.

The cards work in paragraphs, headings, lists (nested ones too), quotes and tables. A table too wide for the window is wrapped to fit it, as Claude Code wraps its own:

<p align="center">
<img src="assets/card-epic.png" width="334" alt="Card for open epic #1 with assignee, comments and label">
<img src="assets/card-nested-list.png" width="334" alt="Card for done issue #9 in a nested list">
<br>
<img src="assets/card-table-merged.png" width="334" alt="Card for merged PR #39 with +50 −6, over a table">
<img src="assets/card-table-closed.png" width="334" alt="Card for closed PR #42 in a table">
</p>

**The card shows where an issue sits.** When it has a parent, blockers, sub-issues or a PR that closes it, the card grows into a stack inside one frame in its state colour:

- the parent on top;
- "blocked by" and "blocks" rows on the card itself;
- the sub-issues beside it, with a progress bar and `+N more` past the cap, in GitHub's own order. They go on the right, else on the left, else under the card when the window is too narrow;
- "closed by" under it.

A PR's card lists the issues it closes, and the ones its description says it "contributes to". Every number in the stack is a link, and items that are no longer open are dim. Each part has its own switch in the settings.

**A badge row under each message** sums up every reference in it, and each badge has the same card on hover. Questions Claude asks you get a row for each reference above the question box, with its state and title: Claude Code lets nothing pop up over a question, so what the card would say is written out.

**`#` in the prompt suggests references.** This branch's open PR comes first, then the references mentioned in this session, then their parents, blockers, sub-issues and linked PRs. Each row says why it is there (`this branch`, `sub-issue of #26`, `blocks #26, #27`). Type digits to match a number or words to match a title; a number not seen yet is looked up. `#26/` lists everything related to #26 in the order the card shows it, past the cap too. Taking a row writes the plain `#27`.

**References in your draft take their state colour**, with the icon and state written after them in dim text. That text is only drawn: what you send is the plain `#27`.

## Why it's nice

- **No setup per repo.** A bare `#1234` links to the GitHub repo of the folder Claude Code runs in. `owner/repo#1234` works anywhere.
- **Light on your API quota.** References seen at about the same time share one GraphQL query per repo, relations included: 1 point for 10 numbers, 2 for 25, 3 for 50. Results are cached across sessions. `/issue-links` shows what the mod has spent.
- **Display only.** The stored conversation, what Claude reads and `/copy` all keep the plain `#1234`. Code blocks, inline code and existing links are left alone.

## Install

```
/plugin install issue-links --marketplace Tiago-0liveira/claude-issue-links
```

Answer `y` to add the marketplace and pick the user scope. Links work right away. For colours, icons and cards, run `/plugin configure issue-links@claude-issue-links` and turn **Show issue/PR state** on.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Show issue/PR state | off | Looks each reference up with `gh` for icons, badges and hover cards |
| Badges under messages | all | The row of references under a message: `all`; `without hover` keeps only references with no hover card in the text (your own messages, blocks left as plain markdown); `off` hides the row. The row above a question always shows |
| Card background | `#161b22` | The hover cards' fill, as a hex colour. Set it to your terminal's background so the cards blend in |
| Card background under the border | on | Fill the border's cells with the card background too; off leaves the border on the terminal's background |
| Cache minutes | 5 | How long a looked-up issue or PR is reused before asking GitHub again |
| Sub-issues shown | 8 | How many sub-issues the card lists before `+N more`, in GitHub's order. At most 20, as more would cost more points; `#N/` in the prompt reaches the rest |
| Stack: parent, blockers, sub-issues, linked PRs | on | One switch per part of the stack around the card. Off only hides that part there: `#` and `#N/` still list it. With all four off the card is as before |
| Fallback repo | empty | `owner/repo` for a bare `#1234` outside a GitHub repo; empty leaves it as plain text |

## Commands

| Command | What it does |
|---|---|
| `/issue-links` | Repo in use, GraphQL points spent today, over 7 days and in all (every session's, added up), cache size, remaining points |
| `/issue-links clear` | Empties the cache, which every session shares; the points stay |

## Requirements

- A terminal that draws OSC 8 hyperlinks: Ghostty, iTerm2, WezTerm, Kitty or the VS Code terminal.
- For the live state: [`gh`](https://cli.github.com), signed in (`gh auth status`).
- For the icons: a font with Nerd Font symbols. Ghostty has them built in; elsewhere, install a [Nerd Font](https://www.nerdfonts.com).
- For hover and click cards: Claude Code's fullscreen mode, which tracks the mouse. Without it, references still show their state and colour and stay clickable.

## Limits

- Hover in the text works on Claude's replies. Your own prompts get links and icons, and their badges carry the cards.
- Blocks the mod can't redraw (a list item holding code or a quote, a table with a word too long to fit, such as a file path) stay as Claude Code draws them. There, a plain click on a reference opens its card under the block, after a short pause while Claude Code rules out a double-click.
- Redrawn blocks aim to match Claude Code's own drawing, but small differences are possible (inline code colour, list markers, a table's header on the left).
- No hover over a question: Claude Code refuses it there. With more than 12 references in one question, they share one row without titles.
- Tool output, such as what `gh` or `git log` printed, is left as it was.
- Autocomplete rows are plain text in Claude Code: they show the icon, not its colour. Only tokens that start with `#` are completed.
- A PR that only "contributes to" an issue shows on the PR's card, not on the issue's: GitHub lists it from the PR's side only.

## Development

The mod is a Claude Code hooks module in `hooks/`:

| File | What it does |
|---|---|
| `linkify.ts` | Finds references and turns them into links |
| `github.ts` | Builds the batched GraphQL query (relations included) and reads the answer |
| `enhancer.ts` | Cache, lookup queue, points counter, and the branch PR and `#N/` lookups |
| `inline.ts` | Reads the markdown blocks the mod redraws |
| `look.ts` | Icons, colours, the hover card and the stack around it |
| `register.tsx` | The hooks: replies with hover cards, badges, question dialogs, `/issue-links`, `#` autocomplete, the draft's colours |

```
claude plugin validate .
claude plugin test .
```

To work on it, point a local marketplace at your clone (`claude plugin marketplace add <clone>`), install from it, and run `/reload-plugins` after each change.

## License

[MIT](LICENSE)
