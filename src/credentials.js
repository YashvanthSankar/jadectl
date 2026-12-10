import { join } from "node:path";
import { readIf, writePrivate } from "./files.js";

/**
 * Where `jadectl connect` keeps the keys it was given, for the agent commands: ~/.config/jadectl/credentials.json
 * (XDG_CONFIG_HOME respected), owner-only, written atomically. Never printed.
 * Shape: { version: 1, default: "<server>", servers: { "<server>": { workspace, keys: { "<tool>": { key, name } } } } }
 */
export const credentialsPath = (io) => join(io.env.XDG_CONFIG_HOME || join(io.home, ".config"), "jadectl", "credentials.json");

export function loadCredentials(io) {
  const text = readIf(credentialsPath(io));
  if (!text) return { version: 1, default: null, servers: {} };
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object" && v.servers && typeof v.servers === "object") return { version: 1, default: v.default ?? null, servers: v.servers };
  } catch {
    // A broken file is treated as empty; connect writes a good one.
  }
  return { version: 1, default: null, servers: {} };
}

/** Adds keys for `server` (replacing those tools' old keys) and makes it the default. */
export function saveKeys(io, server, workspace, keys) {
  const c = loadCredentials(io);
  const s = c.servers[server] ?? { workspace: null, keys: {} };
  for (const k of keys) s.keys[k.tool] = { key: k.key, name: k.name };
  s.workspace = workspace ?? s.workspace;
  c.servers[server] = s;
  c.default = server;
  writePrivate(credentialsPath(io), `${JSON.stringify(c, null, 2)}\n`);
}

/** Drops a tool's key (it stopped working). */
export function forgetKey(io, server, tool) {
  const c = loadCredentials(io);
  if (!c.servers[server]?.keys?.[tool]) return;
  delete c.servers[server].keys[tool];
  writePrivate(credentialsPath(io), `${JSON.stringify(c, null, 2)}\n`);
}

/** The tool this process runs under, from its environment: Claude Code, Codex or Cursor. */
export function toolFromEnv(env) {
  if (env.CLAUDECODE === "1" || env.CLAUDE_CODE_ENTRYPOINT) return "claude-code";
  if (Object.keys(env).some((k) => k.startsWith("CODEX_"))) return "codex";
  if (Object.keys(env).some((k) => k.startsWith("CURSOR_"))) return "cursor";
  return null;
}
