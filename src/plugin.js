import { redact } from "./tools.js";

/** The Jade plugin for Claude Code: https://github.com/YashvanthSankar/jade-plugin (marketplace `jade`). */
export const PLUGIN_REPO = "YashvanthSankar/jade-plugin";
export const PLUGIN_ID = "jade@jade";
export const PLUGIN_STEPS = [
  ["plugin", "marketplace", "add", PLUGIN_REPO],
  ["plugin", "install", PLUGIN_ID, "--scope", "user"],
];
const shown = () => PLUGIN_STEPS.map((a) => `claude ${a.join(" ")}`);

/** True inside a Claude Code session (its Bash tool), where installing a plugin must not be run. */
export const insideClaude = (env) => env.CLAUDECODE === "1" || Boolean(env.CLAUDE_CODE_ENTRYPOINT);

/**
 * After `connect`, offers the Jade plugin for Claude Code (briefs each session from its task, saves checkpoints).
 * Asks first; `--yes` accepts; `--no-plugin` skips. Silent when `claude` isn't on PATH or the plugin is already
 * installed. Inside a Claude Code session, on Windows (its CLI may be a .cmd), or without a terminal to ask in, it
 * only prints the two commands. Never fails `connect`: returns { status, message? } for --json.
 * @param {Record<string, string | boolean>} flags
 * @param {import("./io.js").Io} io
 * @param {(s: string) => void} say prints a line (nothing with --json)
 */
export async function offerPlugin(flags, io, say) {
  if (flags.plugin === false) return { status: "skipped", reason: "no_plugin_flag" };
  if (!io.which("claude")) return { status: "skipped", reason: "no_claude" };
  const printSteps = (intro) => {
    say("");
    say(`  ${intro}`);
    for (const c of shown()) say(`    ${c}`);
  };
  if (insideClaude(io.env)) {
    printSteps("Optional: the Jade plugin briefs every Claude Code session from its task. Install it from a terminal (not inside Claude Code):");
    return { status: "printed", reason: "inside_claude", commands: shown() };
  }
  if (io.platform === "win32") {
    printSteps("Optional: the Jade plugin briefs every Claude Code session from its task. Install it with:");
    return { status: "printed", reason: "windows", commands: shown() };
  }
  const list = await io.run("claude", ["plugin", "list", "--json"]);
  if (list.code === 0) {
    try {
      const installed = JSON.parse(list.stdout);
      if (Array.isArray(installed) && installed.some((p) => p?.id === PLUGIN_ID)) return { status: "already" };
    } catch {
      // An older Claude Code without --json: carry on; install says if it's there.
    }
  }
  if (flags.yes !== true) {
    if (!io.isTTY || flags.json === true) {
      printSteps("Optional: the Jade plugin briefs every Claude Code session from its task. Install it with:");
      return { status: "printed", reason: "not_interactive", commands: shown() };
    }
    say("");
    say("  The Jade plugin for Claude Code briefs each session from its task (checkpoint, decisions, rules) and saves");
    say("  progress and checkpoints as you work. It runs on this machine; transcripts never leave it.");
    const a = (await io.ask("  Install it now? [Y/n] ")).trim();
    if (/^n(o)?$/i.test(a)) {
      printSteps("Skipped. Install it any time with:");
      return { status: "declined", commands: shown() };
    }
  }
  const add = await io.run("claude", PLUGIN_STEPS[0]);
  const install = await io.run("claude", PLUGIN_STEPS[1]);
  if (install.code !== 0) {
    const why = redact(((install.stderr || install.stdout || add.stderr || add.stdout).trim().split("\n")[0] ?? "").slice(0, 200));
    say(`  ✗ Jade plugin not installed${why ? `: ${why}` : ""}. Try it yourself:`);
    for (const c of shown()) say(`    ${c}`);
    return { status: "failed", message: why, commands: shown() };
  }
  say("  ✓ Jade plugin installed for Claude Code. It starts with your next session.");
  return { status: "installed" };
}
