import { join } from "node:path";
import { backup, readIf, writePrivate } from "./files.js";
import { codexHome, ensureCodexInstructions, tilde } from "./instructions.js";

/** The agent tools jadectl can connect, in the order keys are made (Free keeps the first two). */
export const TOOLS = ["claude-code", "codex", "cursor"];
export const TOOL_NAME = { "claude-code": "Claude Code", codex: "Codex", cursor: "Cursor" };

/** The server the Jade plugin's own MCP server points at unless JADE_SERVER says otherwise. */
const DEFAULT_PLUGIN_SERVER = "https://jade.yup.fyi";

/** True when the Jade plugin is installed (its MCP server then serves Jade in Claude Code). */
async function pluginHasMcp(io) {
  const list = await io.run("claude", ["plugin", "list", "--json"]);
  if (list.code !== 0) return false;
  try {
    const installed = JSON.parse(list.stdout);
    return Array.isArray(installed) && installed.some((p) => p?.id === "jade@jade" && p?.enabled !== false);
  } catch {
    return false;
  }
}

/** The MCP server's name in every tool's config. */
export const SERVER_NAME = "jade";

/** A TOML basic string: backslash, quote, newlines and every control character escaped. */
export const tomlString = (s) =>
  // eslint-disable-next-line no-control-regex -- escaping control characters is the point
  `"${String(s).replace(/[\\"\u0000-\u001f\u007f]/g, (ch) => {
    const named = { "\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f" }[ch];
    return named ?? `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`;
  })}"`;

/**
 * ~/.codex/config.toml with `[mcp_servers.jade]` added or replaced (and any `[mcp_servers.jade.*]` sub-tables of the
 * old one dropped); every other line is kept as it was.
 * @param {string | null} text
 * @param {string} url
 * @param {string} key
 */
export function codexConfig(text, url, key) {
  const lines = (text ?? "").split(/\r?\n/);
  const out = [];
  let skipping = false;
  for (const line of lines) {
    const header = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?\s*(#.*)?$/.exec(line);
    if (header) {
      const name = header[1].replace(/\s+/g, "").replace(/"/g, "");
      skipping = name === `mcp_servers.${SERVER_NAME}` || name.startsWith(`mcp_servers.${SERVER_NAME}.`);
    }
    if (!skipping) out.push(line);
  }
  while (out.length && out[out.length - 1].trim() === "") out.pop();
  const block = [`[mcp_servers.${SERVER_NAME}]`, `url = ${tomlString(url)}`, `http_headers = { "Authorization" = ${tomlString(`Bearer ${key}`)} }`];
  return `${out.length ? `${out.join("\n")}\n\n` : ""}${block.join("\n")}\n`;
}

/**
 * ~/.cursor/mcp.json with `mcpServers.jade` added or replaced; other servers and keys are kept. Throws on a file that
 * isn't JSON (it is never overwritten then).
 * @param {string | null} text
 */
export function cursorConfig(text, url, key) {
  let obj = {};
  if (text && text.trim()) {
    try {
      obj = JSON.parse(text);
    } catch {
      throw new Error("~/.cursor/mcp.json isn't valid JSON, so it was left alone. Fix it and run again.");
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("~/.cursor/mcp.json isn't a JSON object, so it was left alone.");
  }
  const servers = obj.mcpServers && typeof obj.mcpServers === "object" && !Array.isArray(obj.mcpServers) ? obj.mcpServers : {};
  obj.mcpServers = { ...servers, [SERVER_NAME]: { url, headers: { Authorization: `Bearer ${key}` } } };
  return `${JSON.stringify(obj, null, 2)}\n`;
}

/** The MCP address on a Jade server. */
export const mcpUrl = (server) => `${server.replace(/\/+$/, "")}/mcp`;

/** Which tools look installed here: a command on PATH or its config folder. */
export function detectTools(io, existsSync) {
  const found = [];
  if (io.which("claude") || existsSync(join(io.home, ".claude"))) found.push("claude-code");
  if (io.which("codex") || existsSync(join(io.home, ".codex"))) found.push("codex");
  if (io.which("cursor") || existsSync(join(io.home, ".cursor"))) found.push("cursor");
  return found;
}

/** Hides any key in text that came from another program (its errors could echo arguments). */
export const redact = (s) => String(s).replace(/(jade|stw)_live_[A-Za-z0-9_-]+/g, "$1_live_…");

/**
 * Connects one tool. Returns { ok, message }. Claude Code goes through its own CLI (user scope); Codex and Cursor
 * config files are backed up, then changed.
 */
export async function configureTool(tool, { io, server, key, yes }) {
  const url = mcpUrl(server);
  if (tool === "claude-code") {
    if (!io.which("claude")) return { ok: false, message: "`claude` isn't on your PATH. Install Claude Code, then run jadectl connect again." };
    // The Jade plugin brings its own MCP server for Jade's default server, keyed from the credentials file: don't add
    // a second one (with the key in Claude Code's config).
    if (server === DEFAULT_PLUGIN_SERVER && (await pluginHasMcp(io))) return { ok: true, message: "the Jade plugin provides the MCP server (key saved for it)" };
    const existing = await io.run("claude", ["mcp", "get", SERVER_NAME]);
    if (existing.code === 0) {
      let replace = yes;
      if (!replace && io.isTTY) replace = /^y(es)?$/i.test((await io.ask("Claude Code already has a `jade` MCP server. Replace it? [y/N] ")).trim());
      if (!replace) return { ok: false, message: "kept the existing `jade` server (run with --yes to replace it)" };
      // Never project scope: that is the repo's .mcp.json, which jadectl doesn't touch.
      for (const scope of ["user", "local"]) await io.run("claude", ["mcp", "remove", SERVER_NAME, "--scope", scope]);
    }
    const add = await io.run("claude", ["mcp", "add", "--transport", "http", SERVER_NAME, url, "--header", `Authorization: Bearer ${key}`, "--scope", "user"]);
    if (add.code !== 0) return { ok: false, message: `\`claude mcp add\` failed: ${redact((add.stderr || add.stdout).trim().split("\n")[0] ?? "")}` };
    return { ok: true, message: "added to Claude Code (all your projects)" };
  }
  if (tool === "codex") {
    const path = join(codexHome(io), "config.toml");
    const before = readIf(path);
    const next = codexConfig(before, url, key);
    const bak = backup(path, io.now());
    writePrivate(path, next);
    // MCP alone isn't enough: Codex doesn't call Jade unless its instructions say to (see instructions.js).
    const ins = ensureCodexInstructions(io);
    return { ok: true, message: `wrote ${tilde(io, path)}${bak ? " (backup next to it)" : ""}; ${ins.message}` };
  }
  if (tool === "cursor") {
    const path = join(io.home, ".cursor", "mcp.json");
    const before = readIf(path);
    let next;
    try {
      next = cursorConfig(before, url, key);
    } catch (e) {
      return { ok: false, message: e.message };
    }
    const bak = backup(path, io.now());
    writePrivate(path, next);
    return { ok: true, message: `wrote ~/.cursor/mcp.json${bak ? " (backup next to it)" : ""}` };
  }
  return { ok: false, message: "unknown tool" };
}
