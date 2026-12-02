# claude-issue-links

**GitHub issues and PRs, live in your Claude Code chat.**

You talk about `#1234` all day. This mod turns every issue and PR reference in the conversation into a clickable link, and (optionally) shows its live state with GitHub's own icons and colours: open, draft, merged, closed, done, not planned. Hover a badge for the title, author, review, diff size and labels.

```
/plugin install issue-links --marketplace Tiago-0liveira/claude-issue-links
```

<!-- screenshots -->

## What it looks like

Claude writes:

> Merged #39 and #37, so #34 and #36 are done. #40 is open for review, #41 is still a draft, and #42 was closed because #25 is not planned.

You see:

- every `#N` becomes a bold link; click (or cmd-click) to open it in your browser;
- after each link, GitHub's own icon for its type and state: open PR, draft, merged, closed PR, open issue, done, not planned, duplicate;
- under the message, a row of badges like `#39 merged` `#40 open` `#41 draft` `#42 closed`, coloured as on GitHub (green open, purple merged or done, red closed, grey draft or not planned), each a link too;
- hovering a badge opens a card on GitHub's dark background:

```
╭────────────────────────────────────────────────────────╮
│ #39  MERGED   pull request                             │   number and pill in the state colour
│ CLI: slugify reads piped stdin (#34)                   │   bold title, also a link
│ @octocat  ✓ approved  +42  −7                          │   blue author, green ✓, green +, red −
│  area:cli   enhancement                                │   labels as chips in their GitHub colours
╰────────────────────────────────────────────────────────╯
```

Questions Claude asks you get the same treatment: a row of coloured, clickable references above the question box.

## Features

- **Links everywhere in the chat**: `#1234` and `owner/repo#1234`, in Claude's replies and your own prompts. Code, existing links and URLs are left alone.
- **Finds your repo by itself**: a bare `#1234` links to the GitHub repo of the folder Claude Code runs in (its `origin` remote, found by git from that folder up, worktrees included).
- **Live state (enhancer)**: GitHub icons in the text, coloured badges under the message, hover cards with title, author, review decision, `+/−` lines or assignees and comments, and labels in their GitHub colours.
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
- Hover cards need Claude Code's fullscreen mode, which tracks the mouse. Without it the badges still show state and colour, and stay clickable.

## Limits

- Hover lives on the badges, not on the `#1234` in the text: Claude Code draws a reply's text as one markdown block that a mod cannot attach hover to.
- Text inside markdown can't be coloured, so the icons in the text take the text colour; the badges carry the colours.
- Tool output (what `gh` or `git log` printed) is left as it was.

## Development

The mod is a Claude Code hooks module in `hooks/`:

| File | What it does |
|---|---|
| `linkify.ts` | Finds references and turns them into links |
| `github.ts` | Builds the batched GraphQL query and reads the answer |
| `enhancer.ts` | Cache, lookup queue and points counter |
| `look.ts` | Icons, colours and the hover card |
| `register.tsx` | The hooks: chat rows, question dialogs, `/issue-links` |

```
claude plugin validate .
claude plugin test .
```

Point a local marketplace at your clone to work on it: `claude plugin marketplace add <clone>`, install from it, then `/reload-plugins` after each change.

## License

[MIT](LICENSE)
