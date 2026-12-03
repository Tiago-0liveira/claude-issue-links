# claude-issue-links

**Your GitHub issues and PRs, live in the Claude Code chat.**

Claude says `#39`. You see whether #39 is open, merged or closed, and hovering it tells you what it actually is, with no trip to the browser.

```
/plugin install issue-links --marketplace Tiago-0liveira/claude-issue-links
```

<p align="center"><img src="assets/hero.png" width="334" alt="A Claude reply with references coloured by state, and the hover card of merged PR #33"></p>

## What you get

**Every `#N` becomes a link in its state colour, with GitHub's own icon:** green for open, purple for merged or done, red for closed, and grey for a draft, not planned or duplicate. Cmd-click opens it.

**Hover a reference for its card**, right where it sits in the text. The card shows the state, the title, the author, `+/−` lines or assignees and comments, and the labels in their GitHub colours. It opens above the reference and stays inside the window.

The cards work in paragraphs, headings, lists (nested ones too), quotes and tables:

<p align="center">
<img src="assets/card-epic.png" width="334" alt="Card for open epic #1 with assignee, comments and label">
<img src="assets/card-nested-list.png" width="334" alt="Card for done issue #9 in a nested list">
<br>
<img src="assets/card-table-merged.png" width="334" alt="Card for merged PR #39 with +50 −6, over a table">
<img src="assets/card-table-closed.png" width="334" alt="Card for closed PR #42 in a table">
</p>

**A badge row under each message** sums up every reference in it, and each badge has the same card on hover. Questions Claude asks you get a row of coloured references above the question box as well.

## Why it's nice

- **No setup per repo.** A bare `#1234` links to the GitHub repo of the folder Claude Code runs in. `owner/repo#1234` works anywhere.
- **Light on your API quota.** References seen at about the same time share one GraphQL query per repo (up to 50 numbers, usually 1 point), and results are cached across sessions. `/issue-links` shows what the mod has spent.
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
| Cache minutes | 5 | How long a looked-up issue or PR is reused before asking GitHub again |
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
- Blocks the mod can't redraw (a list item holding code, a table wider than 120 columns) stay as Claude Code draws them. There, a plain click on a reference opens its card under the block, after a short pause while Claude Code rules out a double-click.
- Redrawn blocks aim to match Claude Code's own drawing, but small differences are possible (inline code colour, list markers).
- Tool output, such as what `gh` or `git log` printed, is left as it was.

## Development

The mod is a Claude Code hooks module in `hooks/`:

| File | What it does |
|---|---|
| `linkify.ts` | Finds references and turns them into links |
| `github.ts` | Builds the batched GraphQL query and reads the answer |
| `enhancer.ts` | Cache, lookup queue and points counter |
| `inline.ts` | Reads the markdown blocks the mod redraws |
| `look.ts` | Icons, colours and the hover card |
| `register.tsx` | The hooks: replies with hover cards, badges, question dialogs, `/issue-links` |

```
claude plugin validate .
claude plugin test .
```

To work on it, point a local marketplace at your clone (`claude plugin marketplace add <clone>`), install from it, and run `/reload-plugins` after each change.

## License

[MIT](LICENSE)
