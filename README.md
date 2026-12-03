# claude-issue-links

**GitHub issues and PRs, live in your Claude Code chat.**

You talk about `#1234` all day. This mod turns every issue and PR reference in the conversation into a clickable link, and (optionally) shows its live state with GitHub's own icons and colours: open, draft, merged, closed, done, not planned. Hover a reference, right in the text, for its title, author, review, diff size, labels and how long ago it last changed.

```
/plugin install issue-links --marketplace Tiago-0liveira/claude-issue-links
```

<!-- screenshots -->

## What it looks like

Claude writes:

> Merged #39 and #37, so #34 and #36 are done. #40 is open for review, #41 is still a draft, and #42 was closed because #25 is not planned.

You see:

- every `#N` becomes a bold link in its state colour (green open, purple merged or done, red closed, grey draft or not planned); cmd-click (or ctrl-click) opens it in your browser;
- after each link, GitHub's own icon for its type and state: open PR, draft, merged, closed PR, open issue, done, not planned, duplicate;
- hovering a reference, in the text itself, opens a card on GitHub's dark background:

```
╭────────────────────────────────────────────────────────╮
│ #39  MERGED   pull request                             │   number and pill in the state colour
│ CLI: slugify reads piped stdin (#34)                   │   bold title, also a link
│ @octocat  ✓ approved  +42  −7                          │   blue author, green ✓, green +, red −
│  area:cli   enhancement                                │   labels as chips in their GitHub colours
╰────────────────────────────────────────────────────────╯
```

Under the message, a row of badges like `#39 merged` `#40 open` `#41 draft` `#42 closed` sums the references up, each a link with the same card on hover.

Questions Claude asks you get the same treatment: a row of coloured, clickable references above the question box.

## Features

- **Links everywhere in the chat**: `#1234` and `owner/repo#1234`, in Claude's replies and your own prompts. Code, existing links and URLs are left alone.
- **Finds your repo by itself**: a bare `#1234` links to the GitHub repo of the folder Claude Code runs in (its `origin` remote, found by git from that folder up, worktrees included).
- **Live state (enhancer)**: references coloured by state with GitHub icons, hover cards right on the text with title, author, review decision, `+/−` lines or assignees and comments, and labels in their GitHub colours, and coloured badges under the message.
- **Hover in any block**: paragraphs, headings, lists (nested too), quotes and tables. A block holding a known reference is drawn by the mod in the same style (a paragraph with a list right under it too), so each reference can carry its card, placed above it and kept inside the window; every other block is drawn by Claude Code as usual. Where the mod can't redraw a block (a list item holding code, a table wider than 120 columns), a plain click on the reference opens its card under the block instead.
- **Cheap on your API quota**: every reference seen at about the same time shares one GraphQL query per repo (up to 50 numbers, usually **1 point**), cached across sessions.
- **Knows what it spends**: `/issue-links` shows the GraphQL points this mod used today, over 7 days and all time, the cache, and your account's remaining points.
- **Display only**: the stored conversation, what Claude reads and `/copy` keep the plain `#1234`.

## Install

```
/plugin install issue-links --marketplace Tiago-0liveira/claude-issue-links
```

Answer `y` to add the marketplace and pick the user scope. Links work right away. To turn on the live state:

```
/plugin configure issue-links@claude-issue-links
```

and set **Show issue/PR state** on.

## Settings

| Setting | Default | What it does |
|---|---|---|
| Show issue/PR state | off | Looks each reference up with `gh` for icons, badges and hover cards |
| Cache minutes | 5 | How long a looked-up issue or PR is reused before asking GitHub again |
| Fallback repo | empty | `owner/repo` for a bare `#1234` outside a GitHub repo; empty leaves it as plain text |

## Commands

| Command | What it does |
|---|---|
| `/issue-links` | Repo in use, GraphQL points spent by this mod, cache size, remaining points |
| `/issue-links clear` | Empties the cache |

## Requirements

- A terminal that draws OSC 8 hyperlinks: Ghostty, iTerm2, WezTerm, Kitty, the VS Code terminal.
- For the live state: [`gh`](https://cli.github.com), signed in (`gh auth status`).
- For the icons: a font with Nerd Font symbols. Ghostty has them built in; elsewhere install a [Nerd Font](https://www.nerdfonts.com).
- Hover and click cards need Claude Code's fullscreen mode, which tracks the mouse. Without it, references still show state and colour and stay clickable.

## Limits

- Only Claude's replies get hover in the text. Your own prompts get links and icons; their badges carry the cards.
- A block the mod redraws aims to look like Claude Code's own drawing, but small differences are possible (inline code colour, list markers).
- References inside code blocks and inline code are never linked: there `#123` is often a colour or an anchor.
- A click card waits a moment before it opens: Claude Code holds a plain click to rule out a double-click.
- Tool output (what `gh` or `git log` printed) is left as it was.

## Development

The mod is a Claude Code hooks module in `hooks/`:

| File | What it does |
|---|---|
| `linkify.ts` | Finds references and turns them into links |
| `github.ts` | Builds the batched GraphQL query and reads the answer |
| `enhancer.ts` | Cache, lookup queue and points counter |
| `inline.ts` | Reads the markdown blocks the mod redraws: paragraphs, headings, lists, quotes, tables |
| `look.ts` | Icons, colours and the hover card |
| `register.tsx` | The hooks: replies drawn with hover cards, badges, question dialogs, `/issue-links` |

```
claude plugin validate .
claude plugin test .
```

Point a local marketplace at your clone to work on it: `claude plugin marketplace add <clone>`, install from it, then `/reload-plugins` after each change.

## License

[MIT](LICENSE)
