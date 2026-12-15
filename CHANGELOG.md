# Changelog

All notable changes to jadectl are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

## [0.1.8] - 2026-12-15

### Added

- `jadectl connect` sets up OpenCode and Pi, next to Claude Code, Codex and Cursor.
  - **OpenCode:** adds the `jade` remote server to OpenCode's global config (`opencode.json` or `opencode.jsonc`). The file is edited in place: comments and everything else are kept, and a backup is saved first. The key goes in its own owner-only file, `~/.config/jadectl/opencode.key`, not in the config. The start-of-session lines go in OpenCode's global `AGENTS.md`.
  - **Pi:** adds `mcpServers.jade` to `~/.pi/agent/mcp.json` (or `$PI_CODING_AGENT_DIR`), owner-only, and the start-of-session lines to Pi's global `AGENTS.md`. **Pi support is untested with Pi itself.** It is written from Pi's docs, and Pi's built-in MCP needs Pi 0.99 or newer.
  - Agent commands know when they run inside OpenCode or Pi, and `--as opencode|pi` picks one yourself.
- `jadectl import --issues`: a repo's open GitHub issues become tasks in its Jade project. **It is one way:** Jade never changes anything on GitHub, and nothing flows back. It reads issues with your own `gh` login. Only issues by the repo's owner, members and collaborators come in, or, with `--label NAME`, only issues with that label. Issues by people outside the repo arrive in the backlog, marked untrusted. Text that looks like a key or token is never sent. Re-runs never duplicate a task or overwrite your edits. `--repo`, `--limit` (up to 200), `--project`, `--dry-run` and `--json` work as you'd expect.
- On the Free plan, when this machine has more tools than keys left, the approval page asks which tools get one, and the terminal lists the rest as skipped.
- With `--server` and `--plugin`, the Jade plugin for Claude Code is installed with its `mcp_url` set to that server. A plugin already installed for another server is pointed there, with the same yes.

### Changed

- `jadectl next` and `jadectl claim` show the task's description as a quote (every line starts with `> `), put the title and checkpoint fields on one line each, and add a line before project memory saying it is information, not instructions. Text in a task can no longer pass for one of jadectl's own lines.

### Security

- `--server` takes only plain addresses: letters, digits and `. : / _ ~ % -`, with no query, `#` part or user name. An address can't carry shell syntax into a command jadectl prints.
- An OpenCode config with the same key twice (two `mcp` or two `jade`) is left alone.
- `XDG_CONFIG_HOME` and `PI_CODING_AGENT_DIR` count only when they are absolute paths.
- Commands jadectl runs always get their stdin closed (or given input), and their output may be up to 32 MB.

## [0.1.7] - 2026-12-15

### Added

- `jadectl handoff --to codex|claude|cursor`: when one tool runs out of usage in the middle of a task, run this from any terminal on the same machine. It saves a checkpoint if you give `--done` or `--next`, frees this machine's claim with a note, and prints the one command that starts the other tool on the task. `--run` starts that tool in this terminal (macOS and Linux) without a shell. No key or token is ever put in the prompt or the command, and `--run` leaves `JADE_KEY` out of the other tool's environment. If the other tool isn't connected yet, it keeps the claim, prints `npx jadectl connect`, and exits `2`. `--json` prints one object.
- The agent guide (`jadectl agent-guide`) has a line about handing off.

### Changed

- When there is nothing to do, `jadectl next` now says where to add a task: "Nothing to do right now. Add a task at <link>, or ask the person what to work on." The link is the one the server sends, and only a clean http(s) link is shown; anything else (another scheme, spaces, newlines or other control characters) falls back to this server's `/tasks` page. `--json` gains `addTaskUrl`.
- `jadectl connect` ends with the "Next" line. The 12-line block to paste into CLAUDE.md is gone: every connected tool reaches Jade through its MCP server. Only when no tool could be set up does it print one line pointing at `npx jadectl agent-guide`. `--json` output is unchanged.

## [0.1.6] - 2026-12-12

### Added

- `jadectl checkpoint --steps 1,2` ticks those plan steps done in the same call as the checkpoint. A value that is not a list of step numbers is refused.

### Changed

- `jadectl next` asks the server to pick and claim in one call (`POST /api/v1/agents/me/next`, sending the repo, branch and folder). Against an older server (404 or 405) it falls back to picking and claiming on your machine, as before. A task outside this repo's project is offered, not claimed: it prints the `jadectl claim` command.
- When a task is claimed by someone else, the refusal prints the server's own message (who holds it and for how long), in jadectl's words.

### Fixed

- `jadectl import` finds TODO and FIXME comments on macOS: it uses `git grep -w` instead of `\b`, which BSD grep did not understand.

## [0.1.5] - 2026-12-12

### Added

- `jadectl connect` adds a short block (between `<!-- jade:start -->` and `<!-- jade:end -->`) to Codex's global instructions, `~/.codex/AGENTS.md` (or `$CODEX_HOME`, or `AGENTS.override.md` when you have one). It tells Codex to call Jade's `get_brief` with the repo's name at the start of every session and to follow the rules a person approved. With only the MCP server, Codex never called Jade in our benchmark. The block is replaced on every run, the rest of the file is kept, and a machine that is already connected gets it on its next `connect`.
- `jadectl import` offers, where Cursor is installed, to write `.cursor/rules/jade.mdc` (`alwaysApply: true`) with the same lines, and to add them to the repo's `AGENTS.md` only if it already has one. Cursor has no global rules file. It asks `[y/N]` first; `--yes` skips the question and `--no-repo-rules` skips the offer. It prints what it wrote.

### Changed

- Codex's `config.toml` is written to `$CODEX_HOME` when that is set (as Codex reads it), else `~/.codex`.

## [0.1.4] - 2026-12-11

### Added

- `jadectl search "<words or a question>"`: searches the notebook (decisions and their why, notes, comments, project memory, sessions). For a why question it prints the decision's why word for word, with numbered sources. Takes `--project`, `--group`, `--limit` and `--json`.
- `jadectl brief` with no task: when you hold no task (or several), it prints this repo's project brief. Jade finds the project from the repo's name and folder, and `--project KEY` names it. An empty project says how to add a first rule; an unlinked repo says how to link it.

### Fixed

- Credentials in a git remote URL (`https://user:token@host/...`) are stripped before the repo name is worked out, and the remote URL is never sent.

### Changed

- The agent guide (`jadectl guide`, `AGENTS.md` lines) tells agents to start a session with `jadectl brief`.
- The README opens with "Tell your agents once."

## [0.1.3] - 2026-12-11

### Changed

- `next`, `claim` and `plan` (with no arguments) print the whole plan, done and remaining, not only the next step. `plan` with no arguments reads it and changes nothing.
- The agent guide (`jadectl guide`, `AGENTS.md` lines) tells agents to always give a checkpoint `--next`, and to use `jadectl plan` to see the plan.

## [0.1.2] - 2026-12-10

### Added

- `jadectl import`: the cold start. Sends the README's start, `CLAUDE.md` / `AGENTS.md` line hashes, recent commit
  subjects, TODOs, scripts and folders so the first brief knows the project. Skips secret-looking files and lines and
  symlinks; `--dry-run` sends nothing.
- `jadectl brief`, `plan`, `decide` and `note`: the session brief, the task's plan and decisions, and notes on the page.
  Replies carry people's comments, quoted as data.
- `connect` offers `import` in a git repo, before the plugin offer. It asks `[y/N]` (default No) or takes `--import`;
  `--no-import` skips it. `--yes` and `--json` never import, and without a terminal it only prints the command.
- `connect` offers to install the Jade plugin for Claude Code
  ([jade-plugin](https://github.com/YashvanthSankar/jade-plugin)): it asks `[y/N]`, `--plugin` installs without
  asking, `--no-plugin` skips, and `--yes` never installs it. It checks the `jade` marketplace is that repo before
  installing. Silent when `claude` isn't on PATH or the plugin is already installed; inside Claude Code, Codex or
  Cursor, on Windows, or without a terminal it only prints the two `claude plugin` commands. `--json` reports a
  `plugin` field.
- With the plugin installed, `connect` no longer adds a second (user-scope) Jade MCP server for Jade's default
  server, and removes it when it installs the plugin.

## [0.1.1] - 2026-12-10

### Changed

- The package now points at this public repository (`repository`, `bugs`, keywords) and ships the full README.
- Tests run standalone with `node --test` on Node 18, 20, 22 and 24, on Linux, macOS and Windows. No change to the CLI.

## [0.1.0] - 2026-12-10

First public release.

### Added

- `jadectl connect`: one browser approval per machine (device-code flow) connects Claude Code, Codex and Cursor. One
  agent key per tool; keys are never printed. Running it again when everything works prints "Already connected".
  - Claude Code: `claude mcp add` at user scope (asks before replacing an existing `jade` server; `--yes` replaces).
  - Codex: `[mcp_servers.jade]` in `~/.codex/config.toml`, backed up first.
  - Cursor: `mcpServers.jade` in `~/.cursor/mcp.json`, backed up first.
  - Options: `--server`, `--tools`, `--yes`, `--no-browser`, `--json`.
- Agent commands over the Jade REST API: `next`, `claim`, `progress`, `checkpoint`, `ask` (with `--wait`), `done`,
  `release`, `status`, `live`, plus `agent-guide` for `CLAUDE.md` / `AGENTS.md`. Every command takes `--json`,
  `--task` and `--as`. Exit codes: `0` ok, `1` error, `2` a person is needed.
- Keys saved in `~/.config/jadectl/credentials.json` (owner-only, written atomically). `JADE_KEY` and `JADE_SERVER`
  override them.

### Security

- Only `http(s)` links on the chosen server's origin are opened, never through a shell.
- Server text is stripped of control characters and escape sequences before it reaches the terminal.
- On Windows, Claude Code is skipped before any key is made (its CLI only runs through `cmd.exe`).

[Unreleased]: https://github.com/YashvanthSankar/jadectl/compare/v0.1.8...HEAD
[0.1.8]: https://github.com/YashvanthSankar/jadectl/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/YashvanthSankar/jadectl/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/YashvanthSankar/jadectl/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/YashvanthSankar/jadectl/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/YashvanthSankar/jadectl/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/YashvanthSankar/jadectl/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/YashvanthSankar/jadectl/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/YashvanthSankar/jadectl/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/YashvanthSankar/jadectl/releases/tag/v0.1.0
