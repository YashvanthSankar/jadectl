import { toolFromEnv } from "./credentials.js";
import { SERVER_NAME, TOOL_NAME, pluginMcpUrl, redact } from "./tools.js";

/** The Jade plugin for Claude Code: https://github.com/YashvanthSankar/jade-plugin (marketplace `jade`). */
export const PLUGIN_REPO = "YashvanthSankar/jade-plugin";
export const MARKETPLACE = "jade";
export const PLUGIN_ID = `jade@${MARKETPLACE}`;
export const PLUGIN_STEPS = [
  ["plugin", "marketplace", "add", PLUGIN_REPO],
  ["plugin", "install", PLUGIN_ID, "--scope", "user"],
];
/**
 * The install steps. On a server other than Jade's default, the install also sets the plugin's `mcp_url` option
 * (plugin 0.3.1+, `claude plugin install --config key=value`), so its MCP server is that server's.
 * @param {string | null} [mcp] the server's MCP address, or null for the default server
 */
export const pluginSteps = (mcp = null) => [PLUGIN_STEPS[0], mcp ? [...PLUGIN_STEPS[1], "--config", `mcp_url=${mcp}`] : PLUGIN_STEPS[1]];
/** The plugin's MCP key helper runs from the plugin's folder from this Claude Code version on. */
export const PLUGIN_MCP_MIN = [2, 1, 238];
/** One argument as a POSIX shell single-quoted word (a ' inside becomes '\''). */
const quote = (a) => `'${a.replace(/'/g, "'\\''")}'`;
/** The steps as commands to paste. The mcp_url value is single-quoted too, though the server address is already safe. */
const shown = (mcp = null) => pluginSteps(mcp).map((a) => `claude ${a.map((x) => (x.startsWith("mcp_url=") ? quote(x) : x)).join(" ")}`);

/** The agent tool this runs inside (Claude Code, Codex, Cursor, OpenCode, Pi), where installing a plugin must not be run. */
export const insideAgent = (env) => toolFromEnv(env);

/** True when `claude plugin list --json` lists the Jade plugin. Null when it can't tell (older Claude Code). */
export async function pluginInstalled(io) {
  const list = await io.run("claude", ["plugin", "list", "--json"]);
  if (list.code !== 0) return null;
  try {
    const installed = JSON.parse(list.stdout);
    return Array.isArray(installed) ? installed.some((p) => p?.id === PLUGIN_ID) : null;
  } catch {
    return null;
  }
}

/** True when Claude Code's marketplace `jade` is this repo on GitHub (not some other marketplace of that name). */
export async function marketplaceIsOurs(io) {
  const r = await io.run("claude", ["plugin", "marketplace", "list", "--json"]);
  if (r.code !== 0) return false;
  try {
    const list = JSON.parse(r.stdout);
    const m = Array.isArray(list) ? list.find((x) => x?.name === MARKETPLACE) : null;
    return Boolean(m && m.source === "github" && String(m.repo ?? "").toLowerCase() === PLUGIN_REPO.toLowerCase());
  } catch {
    return false;
  }
}

/** Claude Code's version as [major, minor, patch], or null. */
export async function claudeVersion(io) {
  const r = await io.run("claude", ["--version"]);
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(r.code === 0 ? r.stdout : "");
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
const atLeast = (v, min) => {
  for (let i = 0; i < 3; i++) if (v[i] !== min[i]) return v[i] > min[i];
  return true;
};

/** Removes the user-scope `jade` MCP server jadectl added, once the plugin serves Jade (Claude Code 2.1.238+). */
async function dropUserMcp(io, say) {
  const v = await claudeVersion(io);
  if (!v || !atLeast(v, PLUGIN_MCP_MIN) || (await io.run("claude", ["mcp", "get", SERVER_NAME])).code !== 0) return false;
  const removed = (await io.run("claude", ["mcp", "remove", SERVER_NAME, "--scope", "user"])).code === 0;
  if (removed) say("  Removed the separate `jade` MCP server: the plugin provides it now.");
  return removed;
}

/**
 * After `connect`, offers the Jade plugin for Claude Code (briefs each session from its task, saves checkpoints).
 * Installs only with consent: `--plugin`, or "y" at a [y/N] prompt in a terminal. `--yes` does not install it;
 * `--no-plugin` skips the offer. Silent when `claude` isn't on PATH or the plugin is already installed for this
 * server. Inside an agent tool (Claude Code, Codex, Cursor, OpenCode, Pi), on Windows, or without a terminal it only
 * prints the two commands. Before installing it checks that the `jade` marketplace is this repo. On a server other
 * than the default, the install sets the plugin's `mcp_url` to this server's /mcp; a plugin already installed with
 * another `mcp_url` is pointed here with the same consent (`claude plugin configure`, the value on stdin). Once the
 * plugin serves this server (Claude Code 2.1.238+), the user-scope `jade` MCP server jadectl added is removed.
 * Never fails `connect`: returns { status, … } for --json.
 * @param {Record<string, string | boolean>} flags
 * @param {import("./io.js").Io} io
 * @param {(s: string) => void} say prints a line (nothing with --json)
 * @param {{ defaultServer: boolean, mcp: string }} ctx whether `connect` used Jade's default server, and its MCP address
 */
export async function offerPlugin(flags, io, say, { defaultServer, mcp }) {
  if (flags.plugin === false) return { status: "skipped", reason: "no_plugin_flag" };
  if (!io.which("claude")) return { status: "skipped", reason: "no_claude" };
  const custom = defaultServer ? null : mcp;
  const printSteps = (intro) => {
    say("");
    say(`  ${intro}`);
    for (const c of shown(custom)) say(`    ${c}`);
  };
  const tool = insideAgent(io.env);
  if (tool) {
    printSteps(`Optional: the Jade plugin briefs every Claude Code session from its task. Install it from a terminal (not inside ${TOOL_NAME[tool] ?? "an agent"}):`);
    return { status: "printed", reason: "inside_agent", commands: shown(custom) };
  }
  if (io.platform === "win32") {
    printSteps("Optional: the Jade plugin briefs every Claude Code session from its task. Install it with:");
    return { status: "printed", reason: "windows", commands: shown(custom) };
  }
  if ((await pluginInstalled(io)) === true) {
    // Installed: right as it is, unless its MCP server is another Jade server's (null: an older plugin, can't tell).
    const current = await pluginMcpUrl(io);
    if (!current || current === mcp) return { status: "already" };
    const configure = `claude plugin configure ${PLUGIN_ID}`;
    let go = flags.plugin === true;
    if (!go) {
      if (!io.isTTY || flags.json === true) {
        say("");
        say(`  The Jade plugin's MCP server is ${current}. To use ${mcp}, set mcp_url with: ${configure}`);
        return { status: "already", mcpUrl: current, commands: [configure] };
      }
      say("");
      go = /^y(es)?$/i.test((await io.ask(`  The Jade plugin's MCP server is ${current}. Point it at ${mcp}? [y/N] `)).trim());
      if (!go) return { status: "already", mcpUrl: current, commands: [configure] };
    }
    const r = await io.run("claude", ["plugin", "configure", PLUGIN_ID, "--values-stdin"], { input: JSON.stringify({ mcp_url: mcp }) });
    if (r.code !== 0) {
      say(`  ✗ The Jade plugin still uses ${current}: ${redact(((r.stderr || r.stdout || "").trim().split("\n")[0] ?? "").slice(0, 200))}. Set mcp_url with: ${configure}`);
      return { status: "failed", mcpUrl: current, commands: [configure] };
    }
    say(`  ✓ The Jade plugin's MCP server is now ${mcp}. Restart Claude Code to use it.`);
    return { status: "configured", mcpUrl: mcp, removedMcp: await dropUserMcp(io, say) };
  }
  if (flags.plugin !== true) {
    if (!io.isTTY || flags.json === true) {
      printSteps("Optional: the Jade plugin briefs every Claude Code session from its task. Install it with:");
      return { status: "printed", reason: "not_interactive", commands: shown(custom) };
    }
    say("");
    say("  The Jade plugin for Claude Code briefs each session from its task (checkpoint, decisions, rules) and saves");
    say("  progress and checkpoints as you work. It runs on this machine; transcripts never leave it.");
    say("  It brings its own Jade MCP server, so the `jade` server jadectl added to Claude Code is removed.");
    const a = (await io.ask("  Install it now? [y/N] ")).trim();
    if (!/^y(es)?$/i.test(a)) {
      printSteps("Not installed. Install it any time with:");
      return { status: "declined", commands: shown(custom) };
    }
  }
  const fail = (why) => {
    say(`  ✗ Jade plugin not installed${why ? `: ${why}` : ""}. To install it yourself:`);
    for (const c of shown(custom)) say(`    ${c}`);
    return { status: "failed", message: why, commands: shown(custom) };
  };
  const firstLine = (r) => redact(((r.stderr || r.stdout || "").trim().split("\n")[0] ?? "").slice(0, 200));
  const add = await io.run("claude", PLUGIN_STEPS[0]);
  if (!(await marketplaceIsOurs(io))) {
    return fail(add.code !== 0 ? firstLine(add) : `a different marketplace is already called "${MARKETPLACE}" (see \`claude plugin marketplace list\`)`);
  }
  const install = await io.run("claude", pluginSteps(custom)[1]);
  if (install.code !== 0) return fail(firstLine(install));
  say(`  ✓ Jade plugin installed for Claude Code${custom ? `, using ${custom}` : ""}. It starts with your next session.`);
  // One Jade MCP server, not two: the plugin's (its key comes from jadectl's credentials) replaces the user-scope one.
  return { status: "installed", removedMcp: await dropUserMcp(io, say) };
}
