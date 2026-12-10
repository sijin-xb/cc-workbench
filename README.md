# cc-workbench

A terminal workbench for Claude Code: a compact status band above the prompt, and a pane beside the chat with conversations, subagents, activity and settings. Built as a Claude Code mod on the official function-hooks API (Claude Code 2.1.310), no patching and no private APIs.

## What it does

- **Top band** (`AbovePrompt`): the workbench mark, the pages, the context-window meter, the current model and the git branch, one row tall and compact by default. It hides itself while a survey holds the band.
- **Workbench pane** (`Pane`, opened with `/ccw`): a left navigation rail and a page body.
  - **Overview** — session id, model, working directory, git root and branch, run state, context meter with real tokens, token counts by kind, running subagents and the newest activity.
  - **Conversations** — the current project's transcripts read from `~/.claude/projects/<encoded-cwd>/*.jsonl`, newest first, with the AI title, the first prompt as summary, age and message count. Search, refresh, select. Switching is done by the engine's `/resume`; the pane shows the exact command.
  - **Agents** — `$.agent.list()` as a tree by `parentId`, each row with type, status, description, parent, tool-call count and the last five tool names; selecting one reads its transcript through `$.session.messages({ agentId })` and shows the newest messages, with per-agent token counts.
  - **Activity** — a bounded timeline (300 events) of prompts, responses, tool calls with their outcome, subagent starts and ends, and errors, with type filters and a more/fewer view.
  - **Settings** — theme, accent, compact layout, top-band toggle, context and token toggles, and which pages are shown. Stored in the mod's own `$.store`, never in `settings.json`.
- **Pane control** — `/ccw` opens it on the last page, `/ccw <page>` on a named one; Esc and the pane's own Close return to the prompt.

## Install

From a checkout, for a single session:

```
claude --plugin-dir "$(pwd)"
```

From the marketplace, at the prompt of a terminal session:

```
/plugin install cc-workbench --marketplace sijin-xb/cc-workbench
```

The pane opens with `/ccw`, `/ccw agents`, `/ccw chats`, `/ccw activity`, `/ccw settings` or `/ccw overview`.

## Develop

```
claude plugin validate .
claude plugin test .
npx -y typescript@5 tsc -p .
```

`claude --debug` writes `<plugin>: <event> ...` lines for every refused hook and every failed module load.

## What is real and what is not

- Session data comes from `$.session.*`, `$.agent.list()`, `$.store`, `$.fs` and `$.process` (for `git rev-parse`). No simulated figures.
- Conversation switching uses the engine's `/resume <id>` because this build has no `$.session.load`; the mod does not pretend to switch in place.
- Messaging a subagent is left to the engine's `SendMessage`; the pane observes only.
- The pane needs a terminal wide enough for the surface to place it (about 110 columns for a docked pane in fullscreen); below that it waits undrawn and the band stays usable.
- Text colors stay the engine's; the theme setting moves the accent and the border color, not the whole palette.
- The mod was written against the 2.1.310 declarations; the API is early access and may move between releases. `claude plugin validate` names anything the engine would refuse.

## Layout

```
.claude-plugin/plugin.json   manifest (name cc-workbench, types contract)
hooks/hooks.json             one hooks module
hooks/register.tsx           the mod
types/index.d.ts             PluginState contract
tests/workbench.test.tsx     engine tests
```

## API used

`ui.render` (`AbovePrompt`, `Pane`), `ui.close`, `$.ui.open`, `$.ui.toast`, `$.ui.resolve`, `$.command.register`, `command.run`, `$.agent.list`, `$.session.{id,root,cwd,model,turns,repo,usage,messages}`, `$.fs.{list,read}`, `$.process.run`, `$.env.get`, `$.store`, `$.state` via `atom`/`read`/`update`, and the events `session.start`, `prompt.submit`, `turn.complete`, `tool.call`, `agent.spawn`, `classic.SubagentStop`, `session.measure` and `ui.close`.
