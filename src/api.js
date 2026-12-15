import { redact } from "./tools.js";

/** A failed call: `code` is the API's `error` (or "network"), `status` the HTTP status (0 when nothing answered). */
export class ApiError extends Error {
  constructor(status, code, body = null, retryAfter = null) {
    super(`${status} ${code}`);
    this.status = status;
    this.code = code;
    this.body = body;
    this.retryAfter = retryAfter;
  }
}

/**
 * The server address as given, without a trailing slash; http(s) only. Only URL-safe characters, and no query or
 * fragment: the address ends up in commands jadectl prints for a person to paste (the plugin's mcp_url), so it can
 * never carry shell syntax. The one exception is the brackets of http://[::1].
 */
export function normalizeServer(s) {
  const v = String(s ?? "").trim().replace(/\/+$/, "");
  if (!/^[A-Za-z0-9.:/_~%-]+$/.test(v.replace(/^(https?:\/\/)\[::1\]/, "$1localhost"))) {
    throw new Error(`"${v.replace(/[^\x20-\x7e]/g, "?")}" isn't a server address: use only letters, digits and . : / _ ~ % - (no query or #). Like https://jade.yup.fyi`);
  }
  let u;
  try {
    u = new URL(v);
  } catch {
    throw new Error(`"${v}" isn't a server address. Use something like https://jade.yup.fyi`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("The server address must start with https://");
  if (u.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) throw new Error("Use https:// for a server that isn't on this machine.");
  if (u.search || u.hash || u.username || u.password) throw new Error("The server address can't have a query, a # part or a user name.");
  return v;
}

/**
 * A JSON call to `<server>/api/v1<path>`. `key` is sent as Bearer when given (and never anywhere else).
 * @param {import("./io.js").Io} io
 * @param {string} server
 * @param {string} method
 * @param {string} path
 * @param {{ key?: string, body?: unknown, query?: Record<string, string | undefined> }} [opts]
 */
export async function call(io, server, method, path, { key, body, query } = {}) {
  const url = new URL(`${server}/api/v1${path}`);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
  const headers = { accept: "application/json", "user-agent": "jadectl" };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (key) headers.authorization = `Bearer ${key}`;
  let res;
  try {
    res = await io.fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "error" });
  } catch {
    throw new ApiError(0, "network");
  }
  const text = await res.text().catch(() => "");
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const ra = Number(res.headers.get("retry-after"));
    throw new ApiError(res.status, typeof data?.error === "string" ? data.error : `http_${res.status}`, data, Number.isFinite(ra) && ra > 0 ? ra : null);
  }
  return data;
}

/** Plain words for a failed call. */
export function explain(e, server) {
  if (!(e instanceof ApiError)) return redact(e?.message ?? String(e));
  if (e.code === "network") return `Can't reach ${server}. Check your connection, or the address (--server).`;
  if (e.status === 401) return "This key doesn't work any more (revoked?). Run `npx jadectl connect` once (a person approves it).";
  if (e.status === 429) return `Too many requests. Try again in ${e.retryAfter ?? 60} s.`;
  if (e.status === 402) return e.body?.message ?? "This workspace's plan doesn't allow that.";
  if (e.status === 403) return "This key isn't allowed to do that (read-only, or a project it can't see).";
  if (e.status === 404) return "Not found, or not in a project this key can see.";
  if (e.status === 409) {
    const c = e.body?.code;
    if (c === "paused") return e.body?.message ?? "paused: a person paused this run. Stop work on it.";
    // Servers since loop v2 name the holder and the time left on its claim.
    if (c === "claimed" && typeof e.body?.message === "string") return redact(e.body.message.replace(/\bnext_task\b/g, "`jadectl next`"));
    const words = {
      claimed: "Another agent holds this task. Run `jadectl next` for another.",
      assigned_to_person: "A person is assigned to this task. Leave it alone.",
      closed: "This task is done or cancelled.",
      in_trash: "This task was deleted.",
      not_claimed: "This key doesn't hold that task. Claim it first (`jadectl claim <REF>`).",
    };
    return words[c] ?? `Conflict: ${c ?? "conflict"}.`;
  }
  if (e.status === 400) return `The server refused the request (${(e.body?.issues ?? []).join(", ") || e.code}).`;
  return `The server answered ${e.status} ${e.code}.`;
}
