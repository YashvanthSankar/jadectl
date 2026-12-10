import { toolFromEnv } from "./credentials.js";
import { SERVER_NAME, TOOL_NAME, redact } from "./tools.js";

/** The Jade plugin for Claude Code: https://github.com/YashvanthSankar/jade-plugin (marketplace `jade`). */
export const PLUGIN_REPO = "YashvanthSankar/jade-plugin";
export const MARKETPLACE = "jade";
export const PLUGIN_ID = `jade@${MARKETPLACE}`;
export const PLUGIN_STEPS = [
  ["plugin", "marketplace", "add", PLUGIN_REPO],
  ["plugin", "install", PLUGIN_ID, "--scope", "user"],
];
/** The plugin's MCP key helper runs from the plugin's folder from this Claude Code version on. */
export const PLUGIN_MCP_MIN = [2, 1, 238];
const shown = () => PLUGIN_STEPS.map((a) => `claude ${a.join(" ")}`);

/** The agent tool this runs inside (Claude Code, Codex, Cursor), where installing a plugin must not be run. */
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

/**
 * After `connect`, offers the Jade plugin for Claude Code (briefs each session from its task, saves checkpoints).
 * Installs only with consent: `--plugin`, or "y" at a [y/N] prompt in a terminal. `--yes` does not install it;
 * `--no-plugin` skips the offer. Silent when `claude` isn't on PATH or the plugin is already installed. Inside an
 * agent tool (Claude Code, Codex, Cursor), on Windows, or without a terminal it only prints the two commands.
 * Before installing it checks that the `jade` marketplace is this repo. Once installed (Jade's default server and
 * Claude Code 2.1.238+), it removes the user-scope `jade` MCP server jadectl added, which the plugin replaces.
 * Never fails `connect`: returns { status, … } for --json.
 * @param {Record<string, string | boolean>} flags
 * @param {import("./io.js").Io} io
 * @param {(s: string) => void} say prints a line (nothing with --json)
 * @param {{ defaultServer: boolean }} ctx whether `connect` used Jade's default server
 */
export async function offerPlugin(flags, io, say, { defaultServer }) {
  if (flags.plugin === false) return { status: "skipped", reason: "no_plugin_flag" };
  if (!io.which("claude")) return { status: "skipped", reason: "no_claude" };
  const printSteps = (intro) => {
    say("");
    say(`  ${intro}`);
    for (const c of shown()) say(`    ${c}`);
  };
  const tool = insideAgent(io.env);
  if (tool) {
    printSteps(`Optional: the Jade plugin briefs every Claude Code session from its task. Install it from a terminal (not inside ${TOOL_NAME[tool] ?? "an agent"}):`);
    return { status: "printed", reason: "inside_agent", commands: shown() };
  }
  if (io.platform === "win32") {
    printSteps("Optional: the Jade plugin briefs every Claude Code session from its task. Install it with:");
    return { status: "printed", reason: "windows", commands: shown() };
  }
  if ((await pluginInstalled(io)) === true) return { status: "already" };
  if (flags.plugin !== true) {
    if (!io.isTTY || flags.json === true) {
      printSteps("Optional: the Jade plugin briefs every Claude Code session from its task. Install it with:");
      return { status: "printed", reason: "not_interactive", commands: shown() };
    }
    say("");
    say("  The Jade plugin for Claude Code briefs each session from its task (checkpoint, decisions, rules) and saves");
    say("  progress and checkpoints as you work. It runs on this machine; transcripts never leave it.");
    if (defaultServer) say("  It brings its own Jade MCP server, so the `jade` server jadectl added to Claude Code is removed.");
    const a = (await io.ask("  Install it now? [y/N] ")).trim();
    if (!/^y(es)?$/i.test(a)) {
      printSteps("Not installed. Install it any time with:");
      return { status: "declined", commands: shown() };
    }
  }
  const fail = (why) => {
    say(`  ✗ Jade plugin not installed${why ? `: ${why}` : ""}. To install it yourself:`);
    for (const c of shown()) say(`    ${c}`);
    return { status: "failed", message: why, commands: shown() };
  };
  const firstLine = (r) => redact(((r.stderr || r.stdout || "").trim().split("\n")[0] ?? "").slice(0, 200));
  const add = await io.run("claude", PLUGIN_STEPS[0]);
  if (!(await marketplaceIsOurs(io))) {
    return fail(add.code !== 0 ? firstLine(add) : `a different marketplace is already called "${MARKETPLACE}" (see \`claude plugin marketplace list\`)`);
  }
  const install = await io.run("claude", PLUGIN_STEPS[1]);
  if (install.code !== 0) return fail(firstLine(install));
  say("  ✓ Jade plugin installed for Claude Code. It starts with your next session.");
  // One Jade MCP server, not two: the plugin's (its key comes from jadectl's credentials) replaces the user-scope one.
  let removedMcp = false;
  const v = defaultServer ? await claudeVersion(io) : null;
  if (v && atLeast(v, PLUGIN_MCP_MIN) && (await io.run("claude", ["mcp", "get", SERVER_NAME])).code === 0) {
    removedMcp = (await io.run("claude", ["mcp", "remove", SERVER_NAME, "--scope", "user"])).code === 0;
    if (removedMcp) say("  Removed the separate `jade` MCP server: the plugin provides it now.");
  }
  return { status: "installed", removedMcp };
}
