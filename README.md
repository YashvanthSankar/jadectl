# jadectl

**Hand off the work, not the prompt.** [Jade](https://jade.yup.fyi) is the workspace your AI agents work from: a task
board they take work from, a memory of your team's rules and decisions, and a notebook of what each agent did, for
Claude Code and Codex. `jadectl` connects your agents to it in one command. (Not the Jade/Pug template engine.)

[![npm version](https://img.shields.io/npm/v/jadectl?color=2f6feb&label=npm)](https://www.npmjs.com/package/jadectl)
[![npm downloads](https://img.shields.io/npm/dm/jadectl?color=2f6feb)](https://www.npmjs.com/package/jadectl)
[![CI](https://github.com/YashvanthSankar/jadectl/actions/workflows/ci.yml/badge.svg)](https://github.com/YashvanthSankar/jadectl/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-2f6feb)](LICENSE)
[![node](https://img.shields.io/node/v/jadectl?color=2f6feb)](package.json)

`jadectl` is Jade's open-source command line (MIT). It does two jobs:

1. **`npx jadectl connect`**: one browser approval sets up every agent tool on your machine. No key to copy or paste.
2. **`jadectl next | progress | checkpoint | ask | done`**: the work loop for agents that live in a terminal.

<p align="center">
  <img src="https://raw.githubusercontent.com/YashvanthSankar/jadectl/main/assets/demo.gif" alt="jadectl --help, then jadectl connect setting up Claude Code, Codex and Cursor, then an agent running jadectl next, progress, checkpoint, live and done" width="900">
</p>
<p align="center"><sub>The real jadectl, recorded with <a href="https://github.com/charmbracelet/vhs">VHS</a> against a simulated Jade server (<a href="scripts/demo">scripts/demo</a>). The workspace, projects and task are fictional.</sub></p>

## Contents

- [Quick start](#quick-start)
- [How it works](#how-it-works)
- [Commands](#commands)
- [Per-tool notes](#per-tool-notes)
- [The agent work loop](#the-agent-work-loop)
- [Hand off to another tool](#hand-off-to-another-tool)
- [For agents: paste this into CLAUDE.md or AGENTS.md](#for-agents-paste-this-into-claudemd-or-agentsmd)
- [Security model](#security-model)
- [Your own Jade server](#your-own-jade-server)
- [FAQ](#faq)
- [Roadmap](#roadmap)
- [Contributing](#contributing)

## Quick start

You need Node 18 or newer and a Jade account ([jade.yup.fyi](https://jade.yup.fyi), Free needs no card).

```bash
npx jadectl connect
```

1. jadectl finds Claude Code, Codex, Cursor, OpenCode and Pi on this machine.
2. It shows a code such as `BCDF-GHJK` and opens Jade in your browser.
3. Check the code matches, pick the projects (default: all projects, read and write) and press **Approve**.
4. Restart your agent tools. In any repo, tell your agent: *"take the next Jade task"*.

That's the only step that needs you, once per machine. Running `connect` again when every tool already has a working
key prints "Already connected" and does nothing else.

## How it works

```mermaid
flowchart LR
    A["npx jadectl connect"] --> B["Code shown in the terminal<br/>and opened in Jade"]
    B --> C["You check the code<br/>and press Approve"]
    C --> D["One agent key per tool,<br/>sent to jadectl"]
    D --> E["Claude Code, Codex, Cursor<br/>configured (MCP)"]
    E --> F["Agents work:<br/>next · progress · checkpoint<br/>ask · done · live"]
    F --> G["Jade shows it live:<br/>who is on what, and why"]
```

- **Device approval.** `connect` uses a device-code flow, like signing in to a TV app. The code lasts 10 minutes and
  works once. If your browser is on a different network from the terminal, Jade warns you and asks you to type the
  code instead of just clicking.
- **One key per tool.** Jade makes a separate agent key for each tool, named after the machine ("Claude Code on
  sams-mbp"). Each appears on Jade's **Agents** page, where you can narrow, edit or revoke it.
- **Two ways in.** Tools that speak MCP get Jade as an MCP server (`<server>/mcp`). Agents that prefer the shell use
  the `jadectl` agent commands, which call the same REST API.
- **Live.** Every claim, progress line, question and checkpoint shows up in Jade's live view as it happens.

## Commands

```text
jadectl connect      Connect Claude Code, Codex, Cursor, OpenCode and Pi on this machine (one browser approval)
jadectl import       Import this repo (README, commits, TODOs, scripts) so the first brief knows the project;
                     --issues: its open GitHub issues as tasks, one way
jadectl brief        The session brief: what to know before you start, within a token budget
jadectl search       Search the notebook: decisions and why, notes, comments, memory, sessions
jadectl next         Claim the next task (prefers this repo's project)
jadectl claim        Claim a task by its ref
jadectl progress     Say what you're doing now (keeps the claim alive)
jadectl plan         Set the task's plan, or tick a step
jadectl decide       Record a decision and why on the task
jadectl note         Write a note, the summary or an architecture note on the page
jadectl checkpoint   Save where you are, so any agent can resume
jadectl ask          Ask the person a question (exit 2 while waiting)
jadectl done         Complete the task
jadectl release      Hand the task back
jadectl handoff      Move a task to Codex, Claude Code or Cursor; prints the one command to run
jadectl status       Your claimed tasks, leases, and what waits on the person
jadectl live         The link where the person watches you work
jadectl agent-guide  Print the lines to paste into a repo's CLAUDE.md or AGENTS.md
```

### `connect` options

| Option | What it does |
| --- | --- |
| `--server <url>` | Your Jade server. Default `https://jade.yup.fyi`. |
| `--tools claude-code,codex,cursor,opencode,pi` | Which tools to connect. Default: the ones installed here. |
| `--yes` | Replace an existing `jade` server in Claude Code without asking. (It does not install the plugin.) |
| `--no-browser` | Print the link instead of opening it. |
| `--import` | In a git repo, import it after connecting (as `jadectl import`) without asking. |
| `--no-import` | Don't offer the repo import. |
| `--plugin` | Install the Jade plugin for Claude Code without asking. |
| `--no-plugin` | Don't offer the Jade plugin for Claude Code. |
| `--json` | Machine-readable output. |

### Agent command details

| Command | What it does |
| --- | --- |
| `jadectl import [--project KEY] [--dry-run] [--yes] [--no-repo-rules]` | The cold start. Sends facts about this repo so the first brief knows the project: the start of the README, hashes of `CLAUDE.md` / `AGENTS.md` lines (never the lines), the last 50 commit subjects, `TODO` / `FIXME` lines in tracked files, `package.json` scripts and top-level folders. Never reads `.env`, keys or credential files, or follows symlinks; lines that look like secrets are dropped. `--dry-run` prints what would be sent and sends nothing. |
| `jadectl import --issues [--repo owner/name] [--label NAME] [--limit N] [--project KEY] [--dry-run]` | GitHub Issues become tasks, one way: it reads the repo's newest open issues (50 by default, `--limit` up to 200) with your own `gh` login, and Jade never changes anything on GitHub. Only issues by the repo's owner, members and collaborators come in; `--label NAME` takes only issues with that label, from anyone. Issues by people outside the repo arrive in the backlog, marked untrusted, so no agent takes one until you move it to To do. Pull requests are left out, and an issue whose text looks like a key or token is never sent. Run it again any time: it adds new issues and never duplicates a task or overwrites your edits; a closed issue adds a note to its open task. Needs the [GitHub CLI](https://cli.github.com). |
| `jadectl brief [--task REF \| --project KEY] [--files a,b] [--budget 500..4000]` | Prints the session brief: the task, plan, decisions, memory and rules that matter for the files you are touching, ranked and kept within the token budget (default taken from the server). Without `--files` it uses the files changed on this branch. With no `--task` or `--project`, and no single task held, it prints this repo's brief with no task claimed: the project's rules and gotchas, its decisions, the open tasks and where the last agent stopped. Jade finds the project from the repo's name (never the remote URL): the project a person imported this repo into, else the one whose key or name it is or is a whole word of; when that's ambiguous it says so instead of guessing. |
| `jadectl search "<words or a question>" [--project KEY] [--group page\|decision\|session\|rule\|comment] [--limit N]` | Searches the notebook (what the brief left out): decisions and their why, page notes, comments, project memory, checkpoints and sessions. For a why question whose best match is a decision, it prints that decision's why word for word, with numbered sources. No AI: the same words give the same results. |
| `jadectl plan "<step>" "<step>" …` / `--step N [--state done\|doing\|todo\|skipped]` / `--advance` | Sets the task's plan, ticks a step, or moves to the next one. |
| `jadectl decide "<decision>" [--why "<…>"] [--step N]` | Records a decision, and why, on the task's page. |
| `jadectl note "<text>" [--section note\|summary\|architecture\|overview\|handoff] [--task REF \| --project KEY]` | Writes to the task's page, or the project's with `--project`. People's replies to your notes come back with the command. |
| `jadectl next [--project KEY]` | Claims the next task and prints its ref, title, description, the last checkpoint and the project's memory. Without `--project` it prefers the project whose key or name matches this git repo (remote or folder name) when exactly one does. |
| `jadectl claim <REF>` | Claims that task (for example `ORB-12`). |
| `jadectl progress "<text>"` | One line on what you're doing, shown live. Renews the claim. |
| `jadectl checkpoint --done "<…>" --next "<…>" [--steps 1,2] [--files a,b] [--blockers "<…>"]` | Saves where you are, so any agent, in any tool, can resume. |
| `jadectl ask "<question>" [--wait] [--timeout MIN]` | Asks the person. Exits `2` while waiting. `--wait` checks every 15 to 30 seconds and prints the answer (default timeout 30 minutes). |
| `jadectl done [--note "<…>"]` | Adds the note (a PR link, what changed), then completes the task. |
| `jadectl release [--note "<…>"]` | Hands the task back to **To do**, unassigned. |
| `jadectl handoff [REF] --to codex\|claude\|cursor [--done "<…>"] [--next "<…>"] [--run]` | Moves the task to another tool on this machine, for when this one hits its usage limit. Runs from a plain shell, with no model. See [Hand off to another tool](#hand-off-to-another-tool). |
| `jadectl status` | Tasks you hold, the lease left on each, your last progress line, and any question or pause waiting on the person. |
| `jadectl live [--open]` | Prints the link where the person watches you work. `--open` opens it. |

Every agent command takes `--json` (exactly one JSON object on stdout), `--task <REF>` (default: the one task this key
holds) and `--as claude-code|codex|cursor|opencode|pi`. `JADE_KEY` and `JADE_SERVER` override the saved key and server.

| Exit code | Meaning |
| --- | --- |
| `0` | OK. |
| `1` | An error. The message says what to do. |
| `2` | A person is needed: a question waits, or a person paused your run (stop work on that task). |

No agent command ever prompts or opens a browser. Only `ask --wait` waits, and only for the answer.

## Per-tool notes

| Tool | What `connect` does |
| --- | --- |
| **Claude Code** | Runs `claude mcp add --transport http jade <server>/mcp --header "Authorization: Bearer …" --scope user`, so Jade is available in all your projects. If a `jade` server already exists it asks first (`--yes` replaces it). It never uses project scope, which would write the key into the repo's `.mcp.json`. |
| **Codex** | Adds or replaces `[mcp_servers.jade]` in `~/.codex/config.toml` (or `$CODEX_HOME`). Every other line is kept, and a backup is saved next to the file first. It also adds a short block between `<!-- jade:start -->` and `<!-- jade:end -->` to Codex's global `~/.codex/AGENTS.md` (or `AGENTS.override.md` if you have one), telling Codex to call Jade's `get_brief` at the start of every session. Without it Codex has Jade's tools but doesn't call them. Running `connect` again replaces the block; the rest of the file is kept. |
| **Cursor** | Adds or replaces `mcpServers.jade` in `~/.cursor/mcp.json`. Other servers are kept, and a backup is saved next to the file first. A file that isn't valid JSON is left alone. Cursor has no global rules file, so `jadectl import` offers (per repo, `[y/N]`, `--yes` skips the question) to write `.cursor/rules/jade.mdc` (`alwaysApply: true`) with the same start-of-session lines, and to add them to the repo's `AGENTS.md` if it has one. |
| **OpenCode** | Adds or replaces the `jade` remote server (`"type": "remote"`, `"oauth": false`) in OpenCode's global config, `~/.config/opencode/opencode.json` or `opencode.jsonc` (`$XDG_CONFIG_HOME/opencode`). OpenCode 2 gets it under `mcp.servers`, 1.x under `mcp`. The file is edited in place: comments and everything else are kept, and a backup is saved first; a file that isn't valid JSONC is left alone. The key isn't in that file: it goes in `~/.config/jadectl/opencode.key` (`0600`), and the header reads it with `Bearer {file:…}`. The start-of-session lines go in OpenCode's global `~/.config/opencode/AGENTS.md`, between the same markers as Codex's. If that file doesn't exist and `~/.claude/CLAUDE.md` does, OpenCode reads that one in its place, so jadectl leaves both alone and says how to add the lines. Found by `opencode` on the PATH, `~/.opencode` or its config folder. |
| **Pi** | Adds or replaces `mcpServers.jade` in `~/.pi/agent/mcp.json` (`$PI_CODING_AGENT_DIR`), with `"exposure": "direct"` so the model sees Jade's tools. The key is in that file, `0600`, where Pi's docs keep credentials. The start-of-session lines go in Pi's global `AGENTS.md` there, or the `AGENTS.override.md` or `CLAUDE.md` Pi already reads. Found by its agent folder. Untested with Pi itself: written from Pi's docs (built-in MCP needs Pi 0.99+). |

- **Windows:** Claude Code isn't set up by `connect` yet. Its CLI is a `.cmd` file, which only runs through `cmd.exe`,
  and passing a key through a shell isn't safe. jadectl skips it *before* any key is made and connects the other tools.
  Add Jade to Claude Code from Jade's **Agents** page (**New key**) instead.
- **The Jade plugin for Claude Code:** at the end, `connect` offers to install
  [jade-plugin](https://github.com/YashvanthSankar/jade-plugin), which briefs each Claude Code session from its task
  and saves progress and checkpoints as you work. It asks `[y/N]` (No unless you type y); `--plugin` installs without
  asking, `--no-plugin` skips the offer, and `--yes` never installs it. It runs
  `claude plugin marketplace add YashvanthSankar/jade-plugin`, checks that the `jade` marketplace really is that repo,
  then runs `claude plugin install jade@jade --scope user`. It says nothing when `claude` isn't installed or the
  plugin already is, and only prints the two commands inside Claude Code, Codex, Cursor, OpenCode or Pi, on Windows,
  or without a terminal to ask in. With `--server`, the install sets the plugin's `mcp_url` option to that server's
  `/mcp` (`--config mcp_url=…`); a plugin already installed for another server is pointed there
  (`claude plugin configure`, the value on stdin) with the same yes, or the command is printed.
- **Importing the repo:** in a git repo, `connect` offers `jadectl import` first (before the plugin offer). Like the plugin
  it asks `[y/N]` (No unless you type y); `--import` runs it without asking, `--no-import` skips the offer, and `--yes`
  never imports. Without a terminal, with `--json`, or inside an agent tool it only prints `npx jadectl import`.
- **One Jade MCP server in Claude Code:** the plugin brings its own (its key comes from jadectl's credentials file).
  When the plugin's `mcp_url` is this server's, `connect` doesn't add the user-scope `jade` server, and it removes
  that server once the plugin serves this server (Claude Code 2.1.238 or newer; the prompt says so). The plugin also needs Node 18 or newer on the PATH and network access to your Jade server (the hosted
  `jade.yup.fyi`, or yours); it talks to no other host.
- **Free plan:** Free includes 3 agent keys. When this machine has more tools than keys left, the approval page asks
  which tools get one (the first ones are ticked), and the terminal lists the rest as skipped. `--tools` picks them
  up front.
- **Installed a tool later?** Run `npx jadectl connect` again. Only the missing tool needs an approval.

## The agent work loop

There is no daemon. The agent runs the loop itself:

```text
jadectl next  →  work  →  jadectl progress / jadectl checkpoint  →  jadectl done  →  jadectl next
                    ↘  jadectl ask (exit 2: wait, or work on something else)
                    ↘  jadectl release --note "why" (stuck)
```

1. `jadectl next`. If there is nothing to do, it says where the person adds a task: stop and ask them.
2. Read the memory and checkpoint it printed. Continue from "Next" without redoing "Done".
3. Work. Run `jadectl progress "<what you're doing>"` at each step; it keeps the claim alive.
4. After each meaningful step, and before stopping for any reason, run `jadectl checkpoint`.
5. When it's done: `jadectl done --note "<PR link, what changed>"`, then back to 1.

A claim lasts the workspace's lease (2 hours by default). Every call about the task renews it; if an agent goes quiet
that long, the task goes back to the queue.

## Hand off to another tool

Claude Code hit its usage limit in the middle of a task? From any terminal on the same machine:

```bash
npx jadectl handoff --to codex --done "Wrote the failing test" --next "Fix the handler in auth/callback.ts"
```

```text
Checkpoint saved on ORB-12.
Released ORB-12 from Claude Code with a note, so Codex can claim it with its own key.
Until Codex claims it, ORB-12 is in To do and another agent could take it.

Next, run:
  codex "Continue Jade task ORB-12. Claim it with the Jade claim_task tool (or run: jadectl claim ORB-12), read its last checkpoint and plan, then carry on from its Next step without redoing what is Done."
```

1. **The task.** Give its ref (`jadectl handoff ORB-12 --to codex`), or leave it out and jadectl uses the one task a
   key on this machine holds. If no key holds one, or several do, it says so and asks for the ref.
2. **The checkpoint.** With `--done` or `--next` it saves a checkpoint first. Without them, the agent's last
   checkpoint is what the next tool reads (the Jade plugin saves one when a Claude Code session stops or compacts).
3. **The claim.** An agent key can't hand a task straight to another key: only a person can, from the live view's
   **Hand off**. So jadectl releases this machine's claim with a note, and the other tool claims the task with its own
   key. Until it does, the task is in **To do**, where another agent could take it. Handing off to the same tool (a
   fresh Claude Code session) keeps the claim.
4. **The command.** It prints the one command that starts the other tool on the task: `codex "…"`, `claude "…"` or
   `cursor-agent "…"`. `--run` starts it in this terminal (macOS and Linux), as an argument list with no shell.

What it never does: put a key or token in the prompt, the printed command or the command line (other programs on the
machine can read a command line). The other tool uses the key `jadectl connect` gave it, and `--run` starts it without
`JADE_KEY` in its environment. If that tool isn't connected on this machine, jadectl keeps the claim, prints
`npx jadectl connect`, and exits `2`. `--json` prints one object with the command as an argument array.

What it doesn't do: carry the session's chat. The other tool knows what the checkpoint, plan, notes and project memory
say, and no more. In our tests that saved re-explaining the task; it didn't make the next session more likely to
succeed.

## For agents: paste this into CLAUDE.md or AGENTS.md

`jadectl agent-guide` prints exactly this. It holds no key, so it is safe to commit.

```markdown
## Jade (jadectl)

This repo's tasks live in Jade. Work from them with `npx jadectl` (no setup needed: this machine is connected).

- Start a session with `jadectl brief`: the project's rules, decisions and where the last agent stopped (or your task's brief, if you hold one). Follow the rules.
- Use `jadectl next` to take work (it claims the task and shows its plan, memory and last checkpoint). `jadectl plan` shows the whole plan; tick steps with `jadectl plan --step N`.
- Use `jadectl progress "<what you're doing>"` as you go; it keeps your claim alive.
- Use `jadectl checkpoint --done "<…>" --next "<the next concrete step>" --steps <N,…>` before stopping, and after each meaningful step (`--steps` ticks the plan steps you finished). Always say next: Jade can only guess it from the plan.
- Use `jadectl ask "<question>"` when you need the human (`--wait` waits for the answer).
- When it's done: `jadectl done --note "<PR link, what changed>"`, then `jadectl next`. Stuck: `jadectl release --note "<why>"`.
- Out of usage, or moving to another tool: a person runs `jadectl handoff --to codex` (or claude, cursor) from a shell; it saves a checkpoint, frees the task and prints the command that continues it.
- When the person asks what you've done or how it's going, run `jadectl live` and reply with the link and a 2-line summary from `jadectl status`; keep calling `jadectl progress` so the page stays live.
- If a command says `paused`, stop work on that task. Exit code 2 means a person is needed.
- Never write keys, tokens or passwords into Jade.
```

(A test checks that this block matches the CLI's output word for word.)

## Security model

- **One approval per machine.** A person approves each `connect` in the browser, signed in to Jade. Agents can never
  start that approval themselves: with no key, every agent command just says to run `npx jadectl connect` and exits `1`.
- **Check the code.** The terminal and the browser show the same code. If the request came from a different network
  than your browser's, Jade warns you and asks you to type the code instead.
- **Keys are never printed.** Not in the terminal, not in the browser, not in errors (anything that looks like a key is
  redacted). They go straight into the tools' configs and `~/.config/jadectl/credentials.json`.
- **Owner-only files.** The credentials file, OpenCode's key file and the Codex, Cursor, OpenCode and Pi configs are written atomically with mode `0600`
  (on macOS and Linux). Existing configs are backed up first, also owner-only. Symlinked dotfiles stay symlinks.
- **Same-origin URL opening.** jadectl only opens `http(s)` links on the exact origin of the server you chose; anything
  else is printed, never opened. Links are opened without a shell (`open`, `xdg-open`, or `rundll32` on Windows),
  as a single argument.
- **Terminal-safe output.** Text from the server has control characters and escape sequences stripped before it is
  printed, so it can't rewrite your screen or hide a line.
- **HTTPS only.** Plain `http://` is refused unless the server is on this machine (`localhost`).
- **Plain server addresses.** `--server` takes only letters, digits and `. : / _ ~ % -`, with no query, `#` part or
  user name, so an address can't carry shell syntax into a command jadectl prints.
- **Scoped keys.** Each key reaches only the projects chosen at approval, never more than the person who approved it,
  and can be edited or revoked on Jade's **Agents** page. A revoked key gets `401`, and `connect` replaces it.
- **No dependencies.** jadectl has zero runtime dependencies. The whole CLI is the `bin/` and `src/` folders here.

Found a vulnerability? See [SECURITY.md](SECURITY.md).

## Your own Jade server

Running Jade on your own server? Point jadectl at it:

```bash
npx jadectl connect --server https://jade.example.com
```

`connect` saves that server as the default, so the agent commands use it too. `JADE_SERVER` (or `--server` on any
command) picks another. Keys are stored per server, so one machine can be connected to several.

## FAQ

**Does jadectl edit my repo?**
Only if you say yes. `connect` changes your user-level tool configs (Claude Code at user scope, `~/.codex/config.toml`
and `~/.codex/AGENTS.md`, `~/.cursor/mcp.json`, OpenCode's `opencode.json` and `AGENTS.md`, Pi's `mcp.json` and
`AGENTS.md`) and its own credentials and key files. `jadectl import` asks before it writes
`.cursor/rules/jade.mdc` (and the same lines in an `AGENTS.md` the repo already has). `agent-guide` prints the lines for
`CLAUDE.md` or `AGENTS.md`; you paste them.

**Where is my key?**
In each tool's config and in `~/.config/jadectl/credentials.json` (or `$XDG_CONFIG_HOME/jadectl/`), readable only by
you. Revoke it any time on Jade's **Agents** page.

**MCP or the agent commands: which should my agent use?**
Either. Both call the same API. MCP suits tools that already speak it; the commands suit any agent with a shell, and
give exit codes and `--json` for scripts.

**Which key do the agent commands use?**
`JADE_KEY` if set. Otherwise the key `connect` saved for the tool the command runs under, detected from the environment:
Claude Code (`CLAUDECODE=1`), OpenCode (`OPENCODE=1`), Pi (`PI_CODING_AGENT=true`), Codex (`CODEX_*`) or Cursor
(`CURSOR_*`). `--as` picks one yourself.

**Can I use it in CI or a script?**
Yes. Set `JADE_KEY` (a key made on Jade's Agents page) and use `--json`. Exit code `2` means a person is needed.

**What does jadectl send to Jade?**
Only the calls you see in [`src/`](src): your machine's short host name and the tool names during `connect`; for agent
commands, your text plus the tool name, the git repo name and branch. No file contents, no telemetry.

**Is the Jade app in this repository?**
No. This repository holds only the `jadectl` CLI (MIT). Jade itself is at [jade.yup.fyi](https://jade.yup.fyi).

## Roadmap

These are planned, **not shipped yet**. Follow along at [jade.yup.fyi](https://jade.yup.fyi).

- A Claude Code plugin with hooks, so progress and checkpoints happen without the agent remembering to call them.
- Answering an agent's question from your phone.
- Proof of done on finished tasks.
- Live share pages: a link anyone can open to watch a run.

## Contributing

Bug reports, fixes and docs improvements are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Tests run with plain
`node --test` and no install:

```bash
git clone https://github.com/YashvanthSankar/jadectl && cd jadectl
npm test
```

## License

[MIT](LICENSE) © 2026 Yashvanth S
