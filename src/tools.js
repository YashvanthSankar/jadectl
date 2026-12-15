import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { credentialsPath } from "./credentials.js";
import { backup, readIf, writePrivate } from "./files.js";
import { codexHome, ensureCodexInstructions, ensureOpencodeInstructions, ensurePiInstructions, opencodeHome, piHome, tilde } from "./instructions.js";
import { applyEdits, parseJsonc, prop, setProp } from "./jsonc.js";

/** The agent tools jadectl can connect, in the order keys are made (on Free, the approval page picks which get one). */
export const TOOLS = ["claude-code", "codex", "cursor", "opencode", "pi"];
export const TOOL_NAME = { "claude-code": "Claude Code", codex: "Codex", cursor: "Cursor", opencode: "OpenCode", pi: "Pi" };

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

/**
 * The MCP address the installed Jade plugin uses: its `mcp_url` option (plugin 0.3.1+), or that option's default.
 * Null when it can't tell (no plugin, an older plugin without the option, or a Claude Code without `plugin configure`).
 */
export async function pluginMcpUrl(io) {
  const r = await io.run("claude", ["plugin", "configure", "jade@jade", "--json"]);
  if (r.code !== 0) return null;
  try {
    const c = JSON.parse(r.stdout);
    const v = c?.inputs?.mcp_url ?? c?.schema?.mcp_url?.default;
    return typeof v === "string" && v ? v.replace(/\/+$/, "") : null;
  } catch {
    return null;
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
 * An `mcpServers`-style JSON file with `mcpServers.jade` set to `entry`; other servers and keys are kept. Throws on a
 * file that isn't a JSON object (it is never overwritten then).
 * @param {string | null} text
 * @param {string} label the file, for messages
 */
function mcpServersJson(text, label, entry) {
  let obj = {};
  if (text && text.trim()) {
    try {
      obj = JSON.parse(text);
    } catch {
      throw new Error(`${label} isn't valid JSON, so it was left alone. Fix it and run again.`);
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error(`${label} isn't a JSON object, so it was left alone.`);
  }
  const servers = obj.mcpServers && typeof obj.mcpServers === "object" && !Array.isArray(obj.mcpServers) ? obj.mcpServers : {};
  obj.mcpServers = { ...servers, [SERVER_NAME]: entry };
  return `${JSON.stringify(obj, null, 2)}\n`;
}

/**
 * ~/.cursor/mcp.json with `mcpServers.jade` added or replaced; other servers and keys are kept. Throws on a file that
 * isn't JSON (it is never overwritten then).
 * @param {string | null} text
 */
export const cursorConfig = (text, url, key) => mcpServersJson(text, "~/.cursor/mcp.json", { url, headers: { Authorization: `Bearer ${key}` } });

/**
 * Pi's ~/.pi/agent/mcp.json (https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/mcp.md) with
 * `mcpServers.jade` added or replaced. A `url` makes it streamable HTTP; an Authorization header turns Pi's OAuth off.
 * `exposure: "direct"` declares Jade's tools to the model like built-in ones (Pi's default, codemode, hides them behind
 * scripts, and the start-of-session lines name `get_brief`). The key is in the file, owner-only: Pi's docs keep
 * credentials in this user-level file, next to its own auth.json.
 * @param {string | null} text
 */
export const piConfig = (text, url, key, label = "~/.pi/agent/mcp.json") =>
  mcpServersJson(text, label, { url, headers: { Authorization: `Bearer ${key}` }, exposure: "direct" });

/** Where jadectl keeps OpenCode's key, owner-only, next to its credentials file (not in OpenCode's config). */
export const opencodeKeyPath = (io) => join(dirname(credentialsPath(io)), "opencode.key");

/** A path as written inside OpenCode's `{file:…}`: forward slashes; a `}` would end the reference early. */
export function opencodeRef(path) {
  const p = path.replace(/\\/g, "/");
  if (p.includes("}")) throw new Error(`can't point OpenCode at ${p}: the path has a "}" in it`);
  return p;
}

/**
 * OpenCode's global config (opencode.json or opencode.jsonc, JSONC: comments and trailing commas allowed) with Jade's
 * remote MCP server added or replaced; everything else in the text, comments included, stays as it was. The key isn't
 * in it: the header reads it from a file (`Bearer {file:…}`), so the config can sit in a dotfiles repo.
 * `oauth: false` because Jade takes a header key. Shape: OpenCode 2 lists servers under `mcp.servers`; 1.x under `mcp`
 * itself (which 2 still reads). An existing `jade` entry is replaced where it is.
 * https://opencode.ai/docs/mcp-servers, https://opencode.ai/docs/config
 * Throws (and the file is left alone) on text that isn't JSONC or an `mcp` that isn't an object.
 * @param {string | null} text
 * @param {{ url: string, keyFile: string, v2: boolean, label?: string }} o
 */
export function opencodeConfig(text, { url, keyFile, v2, label = "OpenCode's config" }) {
  const entry = { type: "remote", url, oauth: false, headers: { Authorization: `Bearer {file:${opencodeRef(keyFile)}}` } };
  const wrapped = v2 ? { servers: { [SERVER_NAME]: entry } } : { [SERVER_NAME]: entry };
  const t = text ?? "";
  let root = null;
  if (t.trim()) {
    try {
      root = parseJsonc(t);
    } catch {
      throw new Error(`${label} isn't valid JSON, so it was left alone. Fix it and run again.`);
    }
    if (root.type !== "object") throw new Error(`${label} isn't a JSON object, so it was left alone.`);
  }
  // A new or empty file: written whole.
  if (!root || !root.props?.length) return `${JSON.stringify({ $schema: "https://opencode.ai/config.json", mcp: wrapped }, null, 2)}\n`;
  const edits = [];
  const mcp = prop(root, "mcp");
  if (!mcp) edits.push(setProp(t, root, "mcp", wrapped));
  else {
    if (mcp.value.type !== "object") throw new Error(`${label}: its "mcp" isn't an object, so it was left alone.`);
    const servers = prop(mcp.value, "servers");
    const nested = servers?.value.type === "object" ? servers.value : null;
    if (prop(mcp.value, SERVER_NAME)) edits.push(setProp(t, mcp.value, SERVER_NAME, entry));
    if (nested && prop(nested, SERVER_NAME)) edits.push(setProp(t, nested, SERVER_NAME, entry));
    if (!edits.length) {
      if (nested) edits.push(setProp(t, nested, SERVER_NAME, entry));
      else if (v2 && !servers) edits.push(setProp(t, mcp.value, "servers", { [SERVER_NAME]: entry }));
      else edits.push(setProp(t, mcp.value, SERVER_NAME, entry));
    }
  }
  const out = applyEdits(t, edits);
  // Never write what OpenCode couldn't read back.
  parseJsonc(out);
  return out;
}

/** True for OpenCode 2 or later (`opencode --version`); false when older or when it can't tell. */
async function opencodeIsV2(io) {
  const bin = io.which("opencode") ? "opencode" : existsSync(join(io.home, ".opencode", "bin", "opencode")) ? join(io.home, ".opencode", "bin", "opencode") : null;
  if (!bin) return false;
  const r = await io.run(bin, ["--version"]).catch(() => ({ code: 1, stdout: "" }));
  const m = /(\d+)\.\d+/.exec(r.code === 0 ? r.stdout : "");
  return Boolean(m && Number(m[1]) >= 2);
}

/** The MCP address on a Jade server. */
export const mcpUrl = (server) => `${server.replace(/\/+$/, "")}/mcp`;

/** Which tools look installed here: a command on PATH or its config folder. */
export function detectTools(io, existsSync) {
  const found = [];
  if (io.which("claude") || existsSync(join(io.home, ".claude"))) found.push("claude-code");
  if (io.which("codex") || existsSync(join(io.home, ".codex"))) found.push("codex");
  if (io.which("cursor") || existsSync(join(io.home, ".cursor"))) found.push("cursor");
  // OpenCode's installer puts it in ~/.opencode/bin, often not on PATH.
  if (io.which("opencode") || existsSync(join(io.home, ".opencode")) || existsSync(opencodeHome(io))) found.push("opencode");
  // Pi by its agent folder only (made on its first run): `pi` on PATH alone could be another program.
  if (existsSync(piHome(io))) found.push("pi");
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
    if (await pluginHasMcp(io)) {
      const pluginUrl = await pluginMcpUrl(io);
      // Its `mcp_url` names this server (an older plugin without the option serves only the default server).
      if (pluginUrl ? pluginUrl === url : server === DEFAULT_PLUGIN_SERVER) return { ok: true, message: "the Jade plugin provides the MCP server (key saved for it)" };
    }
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
  if (tool === "opencode") {
    const dir = opencodeHome(io);
    // The file OpenCode's own `opencode mcp add --global` writes to: opencode.json, else opencode.jsonc.
    const path = [join(dir, "opencode.json"), join(dir, "opencode.jsonc")].find((p) => existsSync(p)) ?? join(dir, "opencode.json");
    const keyFile = opencodeKeyPath(io);
    const before = readIf(path);
    let next;
    try {
      next = opencodeConfig(before, { url, keyFile, v2: await opencodeIsV2(io), label: tilde(io, path) });
    } catch (e) {
      return { ok: false, message: e.message };
    }
    writePrivate(keyFile, key);
    let bak = null;
    if (next !== before) {
      bak = backup(path, io.now());
      writePrivate(path, next);
    }
    // MCP alone isn't enough, as with Codex: the start-of-session lines make OpenCode read the brief.
    const ins = ensureOpencodeInstructions(io);
    return { ok: true, message: `wrote ${tilde(io, path)}${bak ? " (backup next to it)" : ""}, key in ${tilde(io, keyFile)}; ${ins.message}` };
  }
  if (tool === "pi") {
    const path = join(piHome(io), "mcp.json");
    const before = readIf(path);
    let next;
    try {
      next = piConfig(before, url, key, tilde(io, path));
    } catch (e) {
      return { ok: false, message: e.message };
    }
    const bak = backup(path, io.now());
    writePrivate(path, next);
    const ins = ensurePiInstructions(io);
    return { ok: true, message: `wrote ${tilde(io, path)}${bak ? " (backup next to it)" : ""}; ${ins.message}` };
  }
  return { ok: false, message: "unknown tool" };
}
