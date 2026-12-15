import { join } from "node:path";
import { ApiError, call, explain, normalizeServer } from "./api.js";
import { UsageError, str } from "./args.js";
import { EXIT, NO_KEY } from "./agent.js";
import { DEFAULT_SERVER } from "./connect.js";
import { loadCredentials, toolFromEnv } from "./credentials.js";
import { readIf } from "./files.js";
import { codexHome } from "./instructions.js";
import { cleanText } from "./safety.js";
import { TOOLS, TOOL_NAME } from "./tools.js";

/** `--to` names a person types, and the tool each one means. */
const TO = { codex: "codex", claude: "claude-code", "claude-code": "claude-code", cursor: "cursor" };
/** The command that starts each tool with a first prompt (interactive). */
const BIN = { codex: "codex", "claude-code": "claude", cursor: "cursor-agent" };
const REF = /^[A-Z][A-Z0-9]{1,4}-\d{1,9}$/;

export const HANDOFF_USAGE = 'jadectl handoff [REF] --to codex|claude|cursor [--done "<…>"] [--next "<…>"] [--run] [--json]';

export const HANDOFF_HELP = `Run it from a plain shell when Claude Code (or any tool) runs out of usage. It needs no model.

  REF            The task, such as ORB-12. Default: the one task a key on this machine holds.
  --to TOOL      codex, claude or cursor: the tool that carries on. It uses its own key from \`jadectl connect\`.
  --done "<…>"   Save a checkpoint first: what is finished.
  --next "<…>"   Save a checkpoint first: the next concrete step.
  --run          Start the tool now, in this terminal (macOS and Linux).
  --json         One JSON object on stdout.

What it does:
  1. Saves the checkpoint, if you gave --done or --next.
  2. Releases this machine's claim with a note, so the other tool can claim the task with its own key.
     (A handoff to the same tool keeps the claim. Only a person can hand a task straight to another key,
     from the live view.)
  3. Prints the one command that starts the other tool on the task. No key is ever in it.

If the other tool isn't connected on this machine, it says so, keeps the claim, and prints \`npx jadectl connect\`.
Exit codes: 0 ok, 1 error, 2 a person is needed (connect the tool first, or the run is paused).`;

/**
 * The first prompt for the receiving tool. It holds the task ref and fixed words only: never a key, a token or any
 * text from the server or the person (the Done and Next go to Jade as a checkpoint, not into argv).
 */
export function handoffPrompt(ref, jadectl = "jadectl") {
  return `Continue Jade task ${ref}. Claim it with the Jade claim_task tool (or run: ${jadectl} claim ${ref}), read its last checkpoint and plan, then carry on from its Next step without redoing what is Done.`;
}

/** One argument as a person would type it in a shell (display only: `--run` never goes through a shell). */
export function shellWord(s) {
  if (/^[A-Za-z0-9_./:=@-]+$/.test(s)) return s;
  if (!/[\\"$`!]/.test(s)) return `"${s}"`;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * Is the tool set up for Jade on this machine? jadectl keeps a key for it (made by `jadectl connect`), and for Codex
 * and Cursor their config has Jade's MCP server. Claude Code's config is read through its own CLI, so for it the
 * saved key is the check.
 */
export function toolConnected(io, server, tool) {
  const creds = loadCredentials(io);
  if (!creds.servers[server]?.keys?.[tool]?.key) return false;
  if (tool === "codex") return /^\s*\[\s*mcp_servers\.("?)jade\1\s*\]/m.test(readIf(join(codexHome(io), "config.toml")) ?? "");
  if (tool === "cursor") {
    try {
      return Boolean(JSON.parse(readIf(join(io.home, ".cursor", "mcp.json")) ?? "{}")?.mcpServers?.jade);
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * The environment for the tool `--run` starts: this one, minus JADE_KEY (the receiving tool uses its own key) and the
 * variables that would make jadectl inside it think it runs under the tool handing off.
 */
export function childEnv(env, tool) {
  const out = { ...env };
  delete out.JADE_KEY;
  if (tool !== "claude-code") {
    delete out.CLAUDECODE;
    delete out.CLAUDE_CODE_ENTRYPOINT;
  }
  if (tool === "cursor") for (const k of Object.keys(out)) if (k.startsWith("CODEX_")) delete out[k];
  return out;
}

/**
 * `jadectl handoff`: move a task to another tool when this one stops (out of usage, say). It runs from a plain shell
 * and needs no model: it saves a checkpoint if --done or --next is given, releases this machine's claim with a note
 * (agent keys can't hand a task to another key: that is a person's action in the live view, so the receiving tool
 * claims it with its own key), and prints the one command that starts the other tool on it. --run starts it.
 * @param {string[]} pos
 * @param {Record<string, string | boolean>} flags
 * @param {import("./io.js").Io} io
 */
export async function handoff(pos, flags, io) {
  const json = flags.json === true;
  const say = (l) => !json && io.out(`${cleanText(l)}\n`);
  const fail = (message, code = EXIT.error, extra = {}) => {
    if (json) io.out(`${JSON.stringify({ ok: false, error: extra.error ?? "error", message, ...extra })}\n`);
    else io.err(`${cleanText(message)}\n`);
    return code;
  };

  const toFlag = str(flags, "to");
  if (!toFlag) return fail(`Say which tool takes the task over: --to codex, claude or cursor.\n\nUsage: ${HANDOFF_USAGE}`, EXIT.error, { error: "usage" });
  const to = TO[toFlag.toLowerCase()];
  if (!to) return fail(`--to is one of codex, claude, cursor (not "${toFlag}").`, EXIT.error, { error: "usage" });
  if (pos.length > 1) return fail(`Give one task ref at most.\n\nUsage: ${HANDOFF_USAGE}`, EXIT.error, { error: "usage" });
  const given = pos[0]?.toUpperCase();
  if (given !== undefined && !REF.test(given)) return fail(`"${pos[0]}" isn't a task ref. A ref looks like ORB-12.`, EXIT.error, { error: "usage" });
  const done = str(flags, "done")?.trim();
  const next = str(flags, "next")?.trim();
  const as = str(flags, "as");
  if (as && !TOOLS.includes(as)) return fail(`--as must be one of ${TOOLS.join(", ")}`, EXIT.error, { error: "usage" });

  // The keys on this machine: JADE_KEY, or every tool's key `connect` saved for this server.
  const creds = loadCredentials(io);
  const serverGiven = str(flags, "server") ?? io.env.JADE_SERVER;
  let server;
  try {
    server = serverGiven ? normalizeServer(serverGiven) : creds.default ?? (io.env.JADE_KEY ? DEFAULT_SERVER : null);
  } catch (e) {
    return fail(e.message, EXIT.error, { error: "usage" });
  }
  /** @type {{ tool: string | null, key: string }[]} */
  let keys = [];
  if (io.env.JADE_KEY) keys = [{ tool: as ?? toolFromEnv(io.env), key: io.env.JADE_KEY }];
  else if (server) {
    const saved = creds.servers[server]?.keys ?? {};
    keys = TOOLS.filter((t) => saved[t]?.key && (!as || t === as)).map((t) => ({ tool: t, key: saved[t].key }));
  }
  if (!server || !keys.length) return fail(NO_KEY, EXIT.error, { error: "no_key" });
  const api = (k, method, path, opts = {}) => call(io, server, method, path, { key: k.key, ...opts });
  const name = (tool) => (tool ? TOOL_NAME[tool] : "This key");

  try {
    // Which key here holds which task.
    const held = [];
    for (const k of keys) {
      const tasks = ((await api(k, "GET", "/agents/me/tasks")).tasks ?? []).filter((t) => t.status === "in_progress");
      for (const t of tasks) held.push({ ref: String(t.ref).toUpperCase(), title: t.title ?? "", k });
    }
    let ref = given;
    if (!ref) {
      // The task this machine holds. One held by another tool is the one to move; one only the receiving tool holds
      // stays where it is.
      const away = held.filter((h) => h.k.tool !== to);
      const pick = away.length ? away : held;
      const refs = [...new Set(pick.map((h) => h.ref))];
      if (!refs.length) return fail(`Which task? No key on this machine holds a task right now, so jadectl can't tell. Pass its ref: jadectl handoff ORB-12 --to ${toFlag.toLowerCase()}`, EXIT.error, { error: "usage" });
      if (refs.length > 1) return fail(`Which task? This machine holds ${refs.length}: ${pick.map((h) => `${h.ref} (${name(h.k.tool)})`).join(", ")}. Pass its ref: jadectl handoff ${refs[0]} --to ${toFlag.toLowerCase()}`, EXIT.error, { error: "usage" });
      ref = refs[0];
    }
    const holder = held.find((h) => h.ref === ref && h.k.tool !== to) ?? held.find((h) => h.ref === ref) ?? null;
    const lines = [];
    const warnings = [];

    if (!holder) {
      // Not held here: check it exists and is open (this key has no run on it, so the read changes nothing).
      const t = (await api(keys[0], "GET", `/tasks/${encodeURIComponent(ref)}`)).task ?? {};
      if (t.status === "done" || t.status === "cancelled") return fail(`${ref} is ${t.status}, so there is nothing to hand off.`, EXIT.error, { error: "closed" });
      if (t.assigneeUserId) warnings.push(`A person is assigned to ${ref}, so no agent can claim it until they unassign it.`);
      else if (t.status === "in_progress" && t.assigneeAgentKeyId) warnings.push(`Another agent holds ${ref}. ${TOOL_NAME[to]} can claim it once that agent releases it or its claim runs out.`);
    }

    // 1. The checkpoint, with the key that holds the task (any key here, if none does: the server decides).
    let checkpoint = null;
    if (done || next) {
      const body = { done: done || `Handed off to ${TOOL_NAME[to]} with jadectl handoff.`, ...(next ? { next } : {}) };
      const r = await api(holder?.k ?? keys[0], "POST", `/tasks/${encodeURIComponent(ref)}/checkpoint`, { body });
      checkpoint = r.checkpoint ?? null;
      lines.push(`Checkpoint saved on ${ref}.`);
    }

    // 2. Can the receiving tool pick it up? It needs its own key on this machine.
    const connected = Boolean(server) && toolConnected(io, server, to);
    if (!connected) {
      const rerun = `jadectl handoff ${ref} --to ${toFlag.toLowerCase()}`;
      if (json) io.out(`${JSON.stringify({ ok: false, error: "not_connected", message: `${TOOL_NAME[to]} isn't connected to Jade on this machine.`, task: ref, from: holder?.k.tool ?? null, to, checkpoint, claim: holder ? "kept" : "none", connected: false, nextCommands: ["npx jadectl connect", rerun] })}\n`);
      else {
        for (const l of lines) say(l);
        say(`${TOOL_NAME[to]} isn't connected to Jade on this machine, so it can't pick up ${ref} yet.${holder ? ` The claim stays with ${name(holder.k.tool)}.` : ""}`);
        say("");
        say("First run (a person approves it in the browser):");
        say("  npx jadectl connect");
        say("Then run this again:");
        say(`  ${rerun}`);
      }
      return EXIT.human;
    }

    // 3. The claim. Agent keys can't hand a task to another key (a person does that in the live view), so the key
    // here releases it with a note and the receiving tool claims it with its own key. Same tool: it keeps the claim.
    let claim = "none";
    if (holder && holder.k.tool === to) {
      claim = "kept";
      lines.push(`${name(to)} already holds ${ref}, so the claim stays. The new session claims it again with the same key.`);
    } else if (holder) {
      const note = `Handed off from ${name(holder.k.tool)} to ${TOOL_NAME[to]} (jadectl handoff). Continue from the last checkpoint.`;
      await api(holder.k, "POST", `/tasks/${encodeURIComponent(ref)}/release`, { body: { note } });
      claim = "released";
      lines.push(`Released ${ref} from ${name(holder.k.tool)} with a note, so ${TOOL_NAME[to]} can claim it with its own key.`);
      warnings.push(`Until ${TOOL_NAME[to]} claims it, ${ref} is in To do and another agent could take it.`);
    } else {
      lines.push(`No key on this machine holds ${ref}, so there was no claim to move.`);
    }

    // 4. The one command to run next. Fixed words and the ref only, never a key.
    const jadectl = io.which("jadectl") ? "jadectl" : "npx jadectl";
    const prompt = handoffPrompt(ref, jadectl);
    const cmd = BIN[to];
    const args = [prompt];
    const commandLine = [cmd, ...args].map(shellWord).join(" ");
    const run = flags.run === true;

    if (json) io.out(`${JSON.stringify({ ok: true, task: ref, from: holder?.k.tool ?? null, to, checkpoint, claim, connected: true, command: { cmd, args }, commandLine, warnings, ran: run })}\n`);
    else {
      for (const l of [...lines, ...warnings]) say(l);
      say("");
      say(run ? `Starting ${TOOL_NAME[to]}:` : "Next, run:");
      say(`  ${commandLine}`);
    }
    if (!run) return EXIT.ok;

    // --run: start the tool directly, with an argument array and no shell.
    if (io.platform === "win32") return fail(`--run doesn't start tools on Windows yet (their commands are .cmd files, which only run through a shell). Run the command above yourself.`, EXIT.error, { error: "unsupported" });
    if (!io.isTTY) return fail(`--run needs a terminal: ${TOOL_NAME[to]} starts interactively. Run the command above yourself.`, EXIT.error, { error: "no_terminal" });
    if (!io.which(cmd)) return fail(`\`${cmd}\` isn't on your PATH. Install ${TOOL_NAME[to]}, or run the command above where it is.`, EXIT.error, { error: "not_installed" });
    if (!io.spawnInteractive) return fail("This jadectl can't start other tools. Run the command above yourself.", EXIT.error, { error: "unsupported" });
    return await io.spawnInteractive(cmd, args, { env: childEnv(io.env, to) });
  } catch (e) {
    if (e instanceof UsageError) return fail(e.message, EXIT.error, { error: "usage" });
    if (e instanceof ApiError) {
      const paused = e.status === 409 && e.body?.code === "paused";
      return fail(explain(e, server), paused ? EXIT.human : EXIT.error, { error: paused ? "paused" : e.code, status: e.status });
    }
    throw e;
  }
}
