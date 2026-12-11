import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * The start-of-session instruction for agents that don't get Jade's brief from a hook (Codex, Cursor). Connected by MCP
 * alone, Codex never called Jade in the 2026-12-12 benchmark (0 of 7 runs followed a rule saved in Jade); with one
 * line telling it to call `get_brief` first, it followed the rules in 6 of 6. jadectl writes these lines between
 * markers, so running it again replaces them and never touches anything else in the file.
 */
export const START = "<!-- jade:start -->";
export const END = "<!-- jade:end -->";

/** @param {"codex" | "cursor"} [client] left out for a repo's AGENTS.md, which several tools read */
export const instructionBlock = (client) =>
  [
    START,
    "## Jade",
    "",
    `At the start of every session in a git repo, call the \`get_brief\` tool on the \`jade\` MCP server with \`repo\` set to this repo's name (from its origin remote; the folder name if it has none)${client ? ` and \`client\` set to \`${client}\`` : ""}, before you change anything.`,
    "Follow the rules in the brief that a person approved. If it answers not_found (no Jade project for this repo), carry on without it.",
    END,
  ].join("\n");

/**
 * `text` with the Jade block added at the end, or put in place of the old one between the markers. Everything outside
 * the markers is kept as it was. Throws (and the caller leaves the file alone) when the markers are broken: a start
 * without an end, an end before the start, or more than one block.
 * @param {string | null} text
 * @param {string} block
 */
export function upsertBlock(text, block) {
  const t = text ?? "";
  const s = t.indexOf(START);
  const e = t.indexOf(END);
  if (s === -1 && e === -1) {
    const body = t.replace(/\s+$/, "");
    return `${body ? `${body}\n\n` : ""}${block}\n`;
  }
  if (s === -1 || e === -1 || e < s || t.indexOf(START, s + 1) !== -1 || t.indexOf(END, e + 1) !== -1) {
    throw new Error(`its ${START} … ${END} lines are broken, so it was left alone`);
  }
  return `${t.slice(0, s)}${block}${t.slice(e + END.length)}`;
}

/**
 * Writes a text file atomically, keeping its permissions (0644 for a new one). A symlink is written through.
 */
export function writeKeepingMode(path, text) {
  let target = path;
  try {
    if (lstatSync(path).isSymbolicLink()) target = realpathSync(path);
  } catch {
    // Not there yet.
  }
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o644;
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, text, { mode });
  chmodSync(tmp, mode);
  renameSync(tmp, target);
}

/**
 * Adds or refreshes the block in a file. Returns "added", "updated" or "unchanged"; throws when the markers are broken.
 * @param {string} path
 * @param {string} block
 * @param {(text: string | null) => string} [fresh] what a new file starts with (default: just the block)
 */
export function ensureBlock(path, block, fresh) {
  const before = existsSync(path) ? readFileSync(path, "utf8") : null;
  const next = before === null && fresh ? fresh(null) : upsertBlock(before, block);
  if (next === before) return "unchanged";
  writeKeepingMode(path, next);
  return before !== null && before.includes(START) ? "updated" : "added";
}

/** Codex's home: $CODEX_HOME, else ~/.codex. */
export const codexHome = (io) => (io.env.CODEX_HOME && io.env.CODEX_HOME.trim()) || join(io.home, ".codex");

/**
 * The global instructions file Codex reads at every session start: AGENTS.override.md in Codex's home when there is
 * one (Codex then reads it in place of AGENTS.md), else AGENTS.md.
 */
export function codexInstructionsPath(io) {
  const home = codexHome(io);
  const override = join(home, "AGENTS.override.md");
  return existsSync(override) ? override : join(home, "AGENTS.md");
}

/** ~/… for paths under the home folder, for messages. */
export const tilde = (io, p) => (p.startsWith(`${io.home}/`) ? `~/${p.slice(io.home.length + 1)}` : p);

/**
 * Adds the block to Codex's global instructions. Returns a short message for connect's output. Never throws.
 * @param {import("./io.js").Io} io
 */
export function ensureCodexInstructions(io) {
  const path = codexInstructionsPath(io);
  try {
    const r = ensureBlock(path, instructionBlock("codex"));
    return { ok: true, changed: r !== "unchanged", path, message: `${r === "unchanged" ? "Jade's start-of-session lines already in" : r === "updated" ? "updated Jade's start-of-session lines in" : "added Jade's start-of-session lines to"} ${tilde(io, path)}` };
  } catch (e) {
    return { ok: false, changed: false, path, message: `${tilde(io, path)}: ${e?.message ?? "not written"}` };
  }
}

/** A new .cursor/rules/jade.mdc: always applied, so every Cursor chat in the repo sees it. */
export const cursorRuleFile = () => `---\ndescription: Read the project's Jade brief at the start of every session\nalwaysApply: true\n---\n\n${instructionBlock("cursor")}\n`;

/**
 * The repo files `jadectl import` offers to write for Cursor (which has no global rules file): .cursor/rules/jade.mdc,
 * and the same block in AGENTS.md only when the repo already has one. Each entry: { path, rel, block, fresh? }.
 */
export function repoInstructionTargets(root) {
  /** @type {{ path: string, rel: string, block: string, fresh?: () => string }[]} */
  const targets = [{ path: join(root, ".cursor", "rules", "jade.mdc"), rel: ".cursor/rules/jade.mdc", block: instructionBlock("cursor"), fresh: cursorRuleFile }];
  const agents = join(root, "AGENTS.md");
  if (existsSync(agents)) targets.push({ path: agents, rel: "AGENTS.md", block: instructionBlock() });
  return targets;
}
