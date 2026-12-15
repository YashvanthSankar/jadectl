import { readFileSync } from "node:fs";
import { UsageError, parseArgs } from "./args.js";
import { agentCommand, resolveAuth, NO_KEY } from "./agent.js";
import { importRepo } from "./import.js";
import { HANDOFF_HELP, HANDOFF_USAGE, handoff } from "./handoff.js";
import { connect } from "./connect.js";
import { AGENT_GUIDE } from "./guide.js";
import { redact } from "./tools.js";

export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

/**
 * The commands, in the order help lists them. `run` gets (positionals, flags, io) and returns an exit code. Adding a
 * command is one entry here.
 */
const agent = (name) => (pos, flags, io) => agentCommand(name, pos, flags, io);
export const COMMANDS = [
  {
    name: "connect",
    summary: "Connect Claude Code, Codex, Cursor, OpenCode and Pi on this machine (one browser approval)",
    usage: "jadectl connect [--server URL] [--tools claude-code,codex,cursor,opencode,pi] [--yes] [--no-browser] [--plugin | --no-plugin] [--import | --no-import] [--json]",
    run: (_pos, flags, io) => connect(flags, io),
  },
  { name: "next", summary: "Claim the next task (prefers this repo's project)", usage: "jadectl next [--project KEY]", run: agent("next") },
  { name: "claim", summary: "Claim a task by its ref", usage: "jadectl claim <REF>", run: agent("claim") },
  { name: "progress", summary: "Say what you're doing now (keeps the claim alive)", usage: 'jadectl progress "<text>" [--task REF]', run: agent("progress") },
  {
    name: "checkpoint",
    summary: "Save where you are, so any agent can resume",
    usage: 'jadectl checkpoint --done "<…>" --next "<…>" [--steps 1,2] [--files a,b] [--blockers "<…>"] [--task REF]',
    run: agent("checkpoint"),
  },
  { name: "ask", summary: "Ask the person a question (exit 2 while waiting)", usage: 'jadectl ask "<question>" [--task REF] [--wait] [--timeout MIN]', run: agent("ask") },
  { name: "done", summary: "Complete the task", usage: 'jadectl done [--note "<…>"] [--task REF]', run: agent("done") },
  { name: "release", summary: "Hand the task back", usage: 'jadectl release [--note "<…>"] [--task REF]', run: agent("release") },
  {
    name: "handoff",
    summary: "Move a task to Codex, Claude Code or Cursor (for when this tool hits its limit); prints the one command to run",
    usage: HANDOFF_USAGE,
    help: HANDOFF_HELP,
    run: (pos, flags, io) => handoff(pos, flags, io),
  },
  { name: "status", summary: "Your claimed tasks, leases, and what waits on the person", usage: "jadectl status", run: agent("status") },
  { name: "live", summary: "The link where the person watches you work", usage: "jadectl live [--task REF] [--open]", run: agent("live") },
  {
    name: "import",
    summary: "Import this repo (README, commits, TODOs, scripts) so the first brief knows the project; --issues: its GitHub issues as tasks",
    usage: "jadectl import [--project KEY] [--dry-run] [--yes] [--no-repo-rules] [--json]\n       jadectl import --issues [--repo owner/name] [--label NAME] [--limit N] [--project KEY] [--dry-run] [--json]",
    help: [
      "--issues: open GitHub issues become tasks in the project, one way (Jade never changes anything on GitHub).",
      "It reads them with your own `gh` login; the GitHub token never leaves gh. Defaults to this folder's repo and the",
      "newest 50 open issues (--limit, up to 200). Only issues by the repo's owner, members and collaborators are",
      "imported; --label NAME imports only issues with that label, from anyone (pick a label people add by hand, not one",
      "an issue template adds). Issues by people outside the repo arrive in the backlog, marked untrusted, and are never",
      "rewritten by a re-run. Pull requests are left out, text that looks like a key or token is skipped, and each task",
      "starts with who wrote the issue. Run it again any time: it adds new issues and updates a task only if the issue",
      "changed and nobody changed the task in Jade. --dry-run lists what it would import and sends nothing.",
    ].join("\n"),
    run: async (_pos, flags, io) => {
      if (flags["dry-run"] === true) return importRepo(flags, io, { key: "", server: "" });
      const auth = resolveAuth(flags, io);
      if (!auth) {
        io.err(`${NO_KEY}\n`);
        return 1;
      }
      return importRepo(flags, io, auth);
    },
  },
  {
    name: "brief",
    summary: "The session brief: the task's, or with no task this repo's project rules and where work stands (ranked, within a token budget)",
    usage: "jadectl brief [--task REF | --project KEY] [--files a,b] [--budget 500..4000] [--json]",
    run: agent("brief"),
  },
  {
    name: "search",
    summary: "Search the notebook: decisions and why, notes, comments, memory, sessions",
    usage: 'jadectl search "<words or a question>" [--project KEY] [--group page|decision|session|rule|comment] [--limit N] [--json]',
    run: agent("search"),
  },
  { name: "plan", summary: "Show the task's whole plan; set it, or tick a step", usage: 'jadectl plan (show it) | plan "<step>" "<step>" … | --step N [--state done|doing|todo|skipped] | --advance [--task REF]', run: agent("plan") },
  { name: "decide", summary: "Record a decision and why on the task", usage: 'jadectl decide "<decision>" [--why "<…>"] [--step N] [--task REF]', run: agent("decide") },
  { name: "note", summary: "Write a note, the summary or an architecture note on the page", usage: 'jadectl note "<text>" [--section note|summary|architecture|overview|handoff] [--task REF | --project KEY]', run: agent("note") },
  {
    name: "agent-guide",
    summary: "Print the lines to paste into a repo's CLAUDE.md or AGENTS.md",
    usage: "jadectl agent-guide",
    run: async (_pos, _flags, io) => {
      io.out(`${AGENT_GUIDE}\n`);
      return 0;
    },
  },
];

export function helpText() {
  const w = Math.max(...COMMANDS.map((c) => c.name.length));
  return [
    `jadectl ${VERSION}: your coding agents and Jade`,
    "",
    "Usage: npx jadectl <command> [options]",
    "",
    "Commands:",
    ...COMMANDS.map((c) => `  ${c.name.padEnd(w)}  ${c.summary}`),
    "",
    "Options for every agent command: --json (machine-readable), --task REF, --as claude-code|codex|cursor|opencode|pi, --server URL.",
    "Agent commands use JADE_KEY if set, else the key `jadectl connect` saved. Exit codes: 0 ok, 1 error, 2 a person is needed.",
    "",
    "Start here: npx jadectl connect",
    "Run `jadectl <command> --help` for a command's options. Docs: https://jade.yup.fyi/docs/agents",
    "",
  ].join("\n");
}

/**
 * @param {string[]} argv
 * @param {import("./io.js").Io} io
 * @returns {Promise<number>}
 */
export async function main(argv, io) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    io.err(`${e.message}\n`);
    return 1;
  }
  const { positionals, flags } = parsed;
  if (flags.version) {
    io.out(`${VERSION}\n`);
    return 0;
  }
  const [name, ...rest] = positionals;
  if (!name) {
    io.out(helpText());
    return flags.help ? 0 : 0;
  }
  if (name === "help") {
    io.out(helpText());
    return 0;
  }
  const cmd = COMMANDS.find((c) => c.name === name);
  if (!cmd) {
    io.err(`Unknown command: ${name}\n\n${helpText()}`);
    return 1;
  }
  if (flags.help) {
    io.out(`${cmd.summary}.\n\nUsage: ${cmd.usage}\n${cmd.help ? `\n${cmd.help}\n` : ""}`);
    return 0;
  }
  try {
    return await cmd.run(rest, flags, io);
  } catch (e) {
    // Plain words, never a stack (a request could hold a key; redact anyway).
    io.err(`${e instanceof UsageError ? e.message : redact(e?.message ?? String(e))}\n`);
    return 1;
  }
}
