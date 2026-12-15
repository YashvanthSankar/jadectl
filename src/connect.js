import { existsSync } from "node:fs";
import { ApiError, call, explain, normalizeServer } from "./api.js";
import { str } from "./args.js";
import { forgetKey, loadCredentials, saveKeys } from "./credentials.js";
import { AGENT_GUIDE_HINT } from "./guide.js";
import { ensureCodexInstructions } from "./instructions.js";
import { insideAgent, offerPlugin } from "./plugin.js";
import { cleanText, safeOpenUrl } from "./safety.js";
import { TOOLS, TOOL_NAME, configureTool, detectTools, mcpUrl } from "./tools.js";

export const DEFAULT_SERVER = "https://jade.yup.fyi";

/** A short machine name for the approval page ("sams-mbp", not "sams-mbp.local"). */
export const shortHost = (h) => String(h || "this-computer").split(".")[0].slice(0, 64) || "this-computer";

/** The tools to connect: --tools, else the ones installed here. */
export function pickTools(flags, io) {
  const given = str(flags, "tools");
  if (given) {
    const list = [...new Set(given.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))];
    const bad = list.filter((t) => !TOOLS.includes(t));
    if (bad.length) throw new Error(`Unknown tool: ${bad.join(", ")}. Use ${TOOLS.join(", ")}.`);
    return list.sort((a, b) => TOOLS.indexOf(a) - TOOLS.indexOf(b));
  }
  return detectTools(io, existsSync);
}

/**
 * `jadectl connect`: one browser approval per machine, then every tool is set up. Keys travel from the server to the
 * tools' configs and the credentials file, and are never printed. Already connected (a working key for every tool)
 * is a silent no-op: no browser, no prompt.
 * @param {import("./io.js").Io} io
 */
export async function connect(flags, io) {
  const server = normalizeServer(str(flags, "server") ?? io.env.JADE_SERVER ?? DEFAULT_SERVER);
  const json = flags.json === true;
  // Server text is cleaned of control characters before it reaches the terminal.
  const say = (s) => !json && io.out(`${cleanText(s)}\n`);
  let tools = pickTools(flags, io);
  // Claude Code gets the offer of the Jade plugin at the end (also on Windows, where only its commands are printed).
  const offer = tools.includes("claude-code") ? () => offerPlugin(flags, io, say, { defaultServer: server === DEFAULT_SERVER, mcp: mcpUrl(server) }) : async () => null;
  if (io.platform === "win32" && tools.includes("claude-code")) {
    // Claude Code's CLI is a .cmd on Windows, which only runs through cmd.exe: not safe with a key in its arguments.
    // Left out before any key is made.
    io.err("Claude Code on Windows isn't set up by jadectl yet: add Jade there from the Agents page (New key). Connecting the other tools.\n");
    tools = tools.filter((t) => t !== "claude-code");
  }
  if (!tools.length) {
    io.err(`No agent tools found on this machine (Claude Code, Codex, Cursor, OpenCode or Pi). Pick them with --tools ${TOOLS.join(",")}\n`);
    return 1;
  }

  // Already connected? Check each saved key still works; only missing or dead ones need an approval.
  const saved = loadCredentials(io).servers[server]?.keys ?? {};
  const missing = [];
  for (const tool of tools) {
    const k = saved[tool]?.key;
    if (!k) {
      missing.push(tool);
      continue;
    }
    try {
      await call(io, server, "GET", "/agents/me/tasks", { key: k });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        forgetKey(io, server, tool);
        missing.push(tool);
      } else if (e instanceof ApiError && e.code === "network") {
        io.err(`${explain(e, server)}\n`);
        return 1;
      }
    }
  }
  if (!missing.length) {
    if (!json) say(`Already connected to ${server}: ${tools.map((t) => TOOL_NAME[t]).join(", ")}.`);
    // Machines connected before 0.1.5 have Codex's MCP server but not its start-of-session lines.
    if (tools.includes("codex")) {
      const ins = ensureCodexInstructions(io);
      if (ins.changed || !ins.ok) say(`  ${ins.ok ? "✓" : "✗"} Codex: ${ins.message}`);
    }
    const plugin = await offer();
    if (json) io.out(`${JSON.stringify({ ok: true, alreadyConnected: true, server, tools, ...(plugin ? { plugin } : {}) })}\n`);
    return 0;
  }

  let start;
  try {
    start = await call(io, server, "POST", "/connect/start", { body: { client_name: "jadectl", hostname: shortHost(io.hostname()), tools: missing } });
  } catch (e) {
    io.err(`${explain(e, server)}\n`);
    return 1;
  }
  say("");
  say(`  Connect ${missing.map((t) => TOOL_NAME[t]).join(", ")} to Jade.`);
  say("");
  say(`  Your code:  ${start.user_code}`);
  say(`  Approve at: ${start.verification_url}`);
  say("");
  if (json) io.err(`${cleanText(`Approve at ${start.verification_url} (code ${start.user_code})`)}\n`);
  // Only a link on the server the person chose is opened; anything else is just printed.
  const openable = safeOpenUrl(start.verification_url, server);
  if (flags.browser !== false && openable) {
    const opened = await io.openUrl(openable).catch(() => false);
    say(opened ? "  Opened your browser. Check the code matches, then press Approve." : "  Open the link above, check the code matches, then press Approve.");
  } else if (flags.browser !== false) say(`  Not opening that link: it isn't on ${server}. Check it before you open it.`);
  else say("  Open the link above, check the code matches, then press Approve.");
  say("  Waiting…");

  let interval = Math.max(1, Number(start.interval) || 3);
  const deadline = io.now() + (Number(start.expires_in) || 600) * 1000;
  let failures = 0;
  let result = null;
  while (!result) {
    await io.sleep(interval * 1000);
    if (io.now() > deadline + 5000) {
      io.err("The code expired before it was approved. Run `npx jadectl connect` again.\n");
      return 1;
    }
    try {
      result = await call(io, server, "POST", "/connect/poll", { body: { device_code: start.device_code } });
      failures = 0;
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.code === "authorization_pending") continue;
      if (e.code === "slow_down") {
        interval += 5;
        continue;
      }
      if (e.code === "access_denied") {
        io.err("Denied in the browser. Nothing was connected.\n");
        return 1;
      }
      if (e.code === "expired_token") {
        io.err("The code expired or was already used. Run `npx jadectl connect` again.\n");
        return 1;
      }
      if (e.status === 429) {
        interval = Math.max(interval, e.retryAfter ?? 10);
        continue;
      }
      if (e.code === "network" && ++failures < 5) continue;
      io.err(`${explain(e, server)}\n`);
      return 1;
    }
  }

  const keys = Array.isArray(result.keys) ? result.keys : [];
  // Saved first, so the agent commands work even if a tool's setup fails below.
  saveKeys(io, server, result.workspace ?? null, keys);
  const lines = [];
  for (const k of keys) {
    const r = await configureTool(k.tool, { io, server, key: k.key, yes: flags.yes === true }).catch((e) => ({ ok: false, message: e?.message ?? "failed" }));
    lines.push({ tool: k.tool, ...r });
    say(`  ${r.ok ? "✓" : "✗"} ${TOOL_NAME[k.tool] ?? k.tool} ${r.ok ? "connected" : "not set up"}: ${r.message}`);
  }
  for (const s of result.skipped ?? []) say(`  – ${TOOL_NAME[s.tool] ?? s.tool} skipped: ${s.message ?? s.reason}`);
  // Two optional offers, import first, then the plugin. Each needs a "y" at a [y/N] prompt or its own flag.
  if (lines.some((l) => l.ok)) await offerImport(flags, io, server, say);
  const plugin = await offer();
  if (json) {
    io.out(`${JSON.stringify({ ok: lines.every((l) => l.ok), server, workspace: result.workspace ?? null, connected: lines, skipped: result.skipped ?? [], ...(plugin ? { plugin } : {}) })}\n`);
  } else {
    say("");
    say(`  Workspace: ${result.workspace ?? "?"}. Restart your agent tools so they load the new server.`);
    // Every connected tool reaches Jade through MCP; only when none was set up does the shell-only route matter.
    if (!lines.some((l) => l.ok)) say(`  ${AGENT_GUIDE_HINT}`);
    say('  Next: in a repo, say "take the next Jade task".');
    say("");
  }
  return lines.every((l) => l.ok) ? 0 : 1;
}

/**
 * In a git repo, offers `jadectl import` (README start, recent commits, TODOs, scripts; never .env or keys) so the first
 * brief knows the project. Runs only with consent: `--import`, or "y" at a [y/N] prompt in a terminal (default No;
 * `--yes` does not count). `--no-import` skips the offer. Without a terminal, with --json, or inside an agent tool it
 * only prints the command. A failure never fails connect.
 */
async function offerImport(flags, io, server, say) {
  if (flags.import === false) return;
  const top = await io.run("git", ["rev-parse", "--show-toplevel"], { cwd: io.cwd }).catch(() => ({ code: 1, stdout: "" }));
  if (top.code !== 0 || !top.stdout.trim()) return;
  const tip = () => say("  Optional: run `npx jadectl import` in a repo so the first brief knows the project.");
  let go = flags.import === true && flags.json !== true;
  if (!go) {
    if (!io.isTTY || flags.json === true || insideAgent(io.env)) return tip();
    say("");
    say("  Import this repo (README start, recent commits, TODOs, scripts; never .env or keys) so the first brief knows the project?");
    go = /^y(es)?$/i.test((await io.ask("  Import now? [y/N] ")).trim());
    if (!go) return tip();
  }
  const { resolveAuth } = await import("./agent.js");
  const { importRepo } = await import("./import.js");
  const auth = resolveAuth({ server }, io);
  if (!auth) return;
  await importRepo({ ...(flags.yes === true ? { yes: true } : {}) }, io, auth).catch((e) => say(`  Import skipped: ${cleanText(e?.message ?? "failed")}`));
}
