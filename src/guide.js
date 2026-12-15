/**
 * What `jadectl agent-guide` prints: the lines a person pastes into a repo's CLAUDE.md or AGENTS.md (jadectl edits repo
 * files only when asked: `jadectl import` offers Jade's start-of-session lines for Cursor). `connect` points at it in one
 * line, only when no tool got Jade's MCP server. Mirrors https://jade.yup.fyi/docs/agent-guide and this repo's README.
 */
export const AGENT_GUIDE = `## Jade (jadectl)

This repo's tasks live in Jade. Work from them with \`npx jadectl\` (no setup needed: this machine is connected).

- Start a session with \`jadectl brief\`: the project's rules, decisions and where the last agent stopped (or your task's brief, if you hold one). Follow the rules.
- Use \`jadectl next\` to take work (it claims the task and shows its plan, memory and last checkpoint). \`jadectl plan\` shows the whole plan; tick steps with \`jadectl plan --step N\`.
- Use \`jadectl progress "<what you're doing>"\` as you go; it keeps your claim alive.
- Use \`jadectl checkpoint --done "<…>" --next "<the next concrete step>" --steps <N,…>\` before stopping, and after each meaningful step (\`--steps\` ticks the plan steps you finished). Always say next: Jade can only guess it from the plan.
- Use \`jadectl ask "<question>"\` when you need the human (\`--wait\` waits for the answer).
- When it's done: \`jadectl done --note "<PR link, what changed>"\`, then \`jadectl next\`. Stuck: \`jadectl release --note "<why>"\`.
- Out of usage, or moving to another tool: a person runs \`jadectl handoff --to codex\` (or claude, cursor) from a shell; it saves a checkpoint, frees the task and prints the command that continues it.
- When the person asks what you've done or how it's going, run \`jadectl live\` and reply with the link and a 2-line summary from \`jadectl status\`; keep calling \`jadectl progress\` so the page stays live.
- If a command says \`paused\`, stop work on that task. Exit code 2 means a person is needed.
- Never write keys, tokens or passwords into Jade.`;

/** `connect`'s one line about the guide, shown only when no MCP tool was set up. */
export const AGENT_GUIDE_HINT = "Agents that only use the shell: `npx jadectl agent-guide`";
