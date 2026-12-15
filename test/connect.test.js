import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { expect } from "./expect.js";
import { parseArgs } from "../src/args.js";
import { main } from "../src/cli.js";
import { credentialsPath } from "../src/credentials.js";
import { codexConfig, cursorConfig } from "../src/tools.js";
import { fakeIo } from "./helpers.js";

const KEY_A = `jade_live_aaaaaaaaaaaaaaaa_${"A".repeat(43)}`;
const KEY_B = `jade_live_bbbbbbbbbbbbbbbb_${"B".repeat(43)}`;
const URL_ = "https://jade.example.com/mcp";

describe("argument parsing", () => {
  it("reads positionals, --x value, --x=value, booleans and --no-x", () => {
    expect(parseArgs(["connect", "--server", "https://a.b", "--tools=codex,cursor", "--yes", "--no-browser", "--json"])).toEqual({
      positionals: ["connect"],
      flags: { server: "https://a.b", tools: "codex,cursor", yes: true, browser: false, json: true },
    });
    expect(parseArgs(["progress", "Running", "tests", "--task", "ORB-1"]).positionals).toEqual(["progress", "Running", "tests"]);
    expect(parseArgs(["-h"]).flags.help).toBe(true);
    expect(() => parseArgs(["next", "--project"])).toThrow("--project needs a value");
  });

  it("prints help with connect first, --version, and refuses unknown commands", async () => {
    const f = fakeIo([]);
    expect(await main([], f.io)).toBe(0);
    const help = f.stdout();
    expect(help.indexOf("connect")).toBeLessThan(help.indexOf("next"));
    for (const c of ["connect", "next", "claim", "progress", "checkpoint", "ask", "done", "release", "status", "live", "agent-guide"]) expect(help).toContain(`  ${c}`);
    const v = fakeIo([]);
    expect(await main(["--version"], v.io)).toBe(0);
    expect(v.stdout()).toBe(`${JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version}\n`);
    const u = fakeIo([]);
    expect(await main(["dance"], u.io)).toBe(1);
  });
});

describe("Codex config.toml", () => {
  it("adds [mcp_servers.jade] and keeps everything else", () => {
    const before = 'model = "o4"\n\n[mcp_servers.github]\nurl = "https://gh.example/mcp"\n';
    const after = codexConfig(before, URL_, KEY_A);
    expect(after).toContain('model = "o4"');
    expect(after).toContain('[mcp_servers.github]\nurl = "https://gh.example/mcp"');
    expect(after).toContain(`[mcp_servers.jade]\nurl = "${URL_}"\nhttp_headers = { "Authorization" = "Bearer ${KEY_A}" }\n`);
    expect(codexConfig(null, URL_, KEY_A)).toBe(`[mcp_servers.jade]\nurl = "${URL_}"\nhttp_headers = { "Authorization" = "Bearer ${KEY_A}" }\n`);
  });

  it("replaces an old jade block (and its sub-tables) in place of appending a second", () => {
    const before = `[mcp_servers.jade]\nurl = "https://old/mcp"\nbearer_token_env_var = "JADE_KEY"\n\n[mcp_servers.jade.env]\nX = "1"\n\n[mcp_servers.other]\ncommand = "x"\n`;
    const after = codexConfig(before, URL_, KEY_B);
    expect(after.match(/\[mcp_servers\.jade\]/g)).toHaveLength(1);
    expect(after).not.toContain("https://old/mcp");
    expect(after).not.toContain("[mcp_servers.jade.env]");
    expect(after).toContain('[mcp_servers.other]\ncommand = "x"');
    expect(after).toContain(KEY_B);
  });
});

describe("Cursor mcp.json", () => {
  it("adds or replaces mcpServers.jade and keeps other servers and keys", () => {
    const before = JSON.stringify({ mcpServers: { github: { url: "https://gh/mcp" }, jade: { url: "https://old/mcp" } }, other: 1 });
    const after = JSON.parse(cursorConfig(before, URL_, KEY_A));
    expect(after).toEqual({ mcpServers: { github: { url: "https://gh/mcp" }, jade: { url: URL_, headers: { Authorization: `Bearer ${KEY_A}` } } }, other: 1 });
    expect(JSON.parse(cursorConfig(null, URL_, KEY_A)).mcpServers.jade.url).toBe(URL_);
    expect(() => cursorConfig("{ not json", URL_, KEY_A)).toThrow("isn't valid JSON");
  });
});

/**
 * The server side of a device sign-in: pending, too fast, then the keys once.
 * @param {{ deny?: boolean, keys?: { tool: string, key: string, name: string }[], skipped?: unknown[] }} [opts]
 */
function deviceRoutes(opts = {}) {
  let polls = 0;
  return [
    [
      "POST /api/v1/connect/start",
      () => ({ body: { device_code: "d".repeat(43), user_code: "BCDF-GHJK", verification_url: "https://jade.example.com/connect?code=BCDF-GHJK", expires_in: 600, interval: 3 } }),
    ],
    [
      "POST /api/v1/connect/poll",
      () => {
        polls++;
        if (polls === 1) return { status: 400, body: { error: "authorization_pending" } };
        if (polls === 2) return { status: 400, body: { error: "slow_down" } };
        if (opts.deny) return { status: 400, body: { error: "access_denied" } };
        if (polls > 3) return { status: 400, body: { error: "expired_token" } };
        return { body: { keys: opts.keys ?? [], skipped: opts.skipped ?? [], workspace: "Orbit", server: "https://jade.example.com" } };
      },
    ],
  ];
}

describe("jadectl connect", () => {
  it("starts, opens the browser, polls (slowing down when told), writes Codex and Cursor configs with backups, saves credentials 600, never prints a key", async () => {
    const keys = [
      { tool: "codex", key: KEY_A, name: "Codex on sams-mbp" },
      { tool: "cursor", key: KEY_B, name: "Cursor on sams-mbp" },
    ];
    const f = fakeIo(deviceRoutes({ keys }));
    mkdirSync(join(f.home, ".codex"), { recursive: true });
    writeFileSync(join(f.home, ".codex", "config.toml"), '[mcp_servers.other]\ncommand = "x"\n');
    const code = await main(["connect", "--server", "https://jade.example.com/", "--tools", "cursor,codex", "--yes"], f.io);
    expect(code, f.stderr()).toBe(0);
    const start = f.calls.find((c) => c.path === "/api/v1/connect/start");
    expect(start.body).toEqual({ client_name: "jadectl", hostname: "sams-mbp", tools: ["codex", "cursor"] });
    expect(start.auth).toBeNull();
    expect(f.opened).toEqual(["https://jade.example.com/connect?code=BCDF-GHJK"]);
    expect(f.calls.filter((c) => c.path === "/api/v1/connect/poll")).toHaveLength(3);
    const codex = readFileSync(join(f.home, ".codex", "config.toml"), "utf8");
    expect(codex).toContain("[mcp_servers.other]");
    expect(codex).toContain(`http_headers = { "Authorization" = "Bearer ${KEY_A}" }`);
    expect(readdirSync(join(f.home, ".codex")).some((n) => n.startsWith("config.toml.bak-"))).toBe(true);
    expect(JSON.parse(readFileSync(join(f.home, ".cursor", "mcp.json"), "utf8")).mcpServers.jade.headers.Authorization).toBe(`Bearer ${KEY_B}`);
    const creds = credentialsPath(f.io);
    // Windows has no owner-only file modes (Node reports 0o666); the file is in the user profile there.
    if (process.platform !== "win32") expect(statSync(creds).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(creds, "utf8"))).toMatchObject({ default: "https://jade.example.com", servers: { "https://jade.example.com": { workspace: "Orbit", keys: { codex: { key: KEY_A }, cursor: { key: KEY_B } } } } });
    const printed = f.stdout() + f.stderr();
    expect(printed).toContain("BCDF-GHJK");
    expect(printed).toContain("Codex connected");
    expect(printed).toContain("Cursor connected");
    // The ending is short: the Next line is last, with no paste-in block (every tool got the MCP server).
    const lastLines = f.stdout().trimEnd().split("\n");
    expect(lastLines.at(-1)).toBe('  Next: in a repo, say "take the next Jade task".');
    expect(printed).not.toContain("CLAUDE.md");
    expect(printed).not.toContain("agent-guide");
    expect(printed).not.toContain("## Jade (jadectl)");
    expect(printed).not.toContain(KEY_A.slice(10));
    expect(printed).not.toContain(KEY_B.slice(10));
  });

  it("is a silent no-op when every tool already has a working key: no start, no browser", async () => {
    const f = fakeIo([...deviceRoutes({ keys: [{ tool: "cursor", key: KEY_A, name: "Cursor on sams-mbp" }] }), ["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: [] } })]]);
    expect(await main(["connect", "--server", "https://jade.example.com", "--tools", "cursor", "--no-browser"], f.io)).toBe(0);
    const before = f.calls.length;
    expect(await main(["connect", "--server", "https://jade.example.com", "--tools", "cursor"], f.io)).toBe(0);
    const again = f.calls.slice(before);
    expect(again.map((c) => c.path)).toEqual(["/api/v1/agents/me/tasks"]);
    expect(again[0].auth).toBe(`Bearer ${KEY_A}`);
    expect(f.opened).toEqual([]);
    expect(f.stdout()).toContain("Already connected");
  });

  it("asks again only for a tool whose key stopped working or is new", async () => {
    const f = fakeIo([...deviceRoutes({ keys: [{ tool: "codex", key: KEY_B, name: "Codex" }] }), ["GET /api/v1/agents/me/tasks", (c) => (c.auth === `Bearer ${KEY_A}` ? { body: { tasks: [] } } : undefined)]]);
    mkdirSync(join(f.home, ".config", "jadectl"), { recursive: true });
    writeFileSync(credentialsPath(f.io), JSON.stringify({ version: 1, default: "https://jade.example.com", servers: { "https://jade.example.com": { keys: { cursor: { key: KEY_A } } } } }));
    expect(await main(["connect", "--server", "https://jade.example.com", "--tools", "cursor,codex", "--no-browser"], f.io)).toBe(0);
    expect(f.calls.find((c) => c.path === "/api/v1/connect/start").body).toMatchObject({ tools: ["codex"] });
  });

  it("denied, expired and offline end with exit 1 and plain words", async () => {
    const d = fakeIo(deviceRoutes({ deny: true }));
    expect(await main(["connect", "--server", "https://jade.example.com", "--tools", "codex", "--no-browser"], d.io)).toBe(1);
    expect(d.stderr()).toContain("Denied");
    expect(existsSync(join(d.home, ".codex", "config.toml"))).toBe(false);
    const off = fakeIo([], { fetch: (async () => { throw new TypeError("fetch failed"); }) });
    expect(await main(["connect", "--server", "https://jade.example.com", "--tools", "codex"], off.io)).toBe(1);
    expect(off.stderr()).toContain("Can't reach https://jade.example.com");
    const bad = fakeIo([]);
    expect(await main(["connect", "--server", "http://jade.example.com", "--tools", "codex"], bad.io)).toBe(1);
  });

  it("points at `jadectl agent-guide` in one line, before Next, only when no tool got the MCP server", async () => {
    const f = fakeIo(deviceRoutes({ keys: [{ tool: "claude-code", key: KEY_A, name: "Claude Code on sams-mbp" }] }), {
      which: (c) => c === "claude",
      run: async (cmd, args) => ({ code: cmd === "claude" && args[0] === "mcp" && args[1] === "add" ? 1 : 0, stdout: "", stderr: "boom" }),
    });
    expect(await main(["connect", "--server", "https://jade.example.com", "--tools", "claude-code", "--no-browser", "--no-plugin"], f.io)).toBe(1);
    const out = f.stdout().trimEnd().split("\n");
    expect(out.at(-1)).toBe('  Next: in a repo, say "take the next Jade task".');
    expect(out.at(-2)).toBe("  Agents that only use the shell: `npx jadectl agent-guide`");
    expect(f.stdout().match(/agent-guide/g)).toHaveLength(1);
    expect(f.stdout()).not.toContain("## Jade (jadectl)");
  });

  it("--json keeps its shape: one JSON object with ok, server, workspace, connected and skipped", async () => {
    const f = fakeIo(deviceRoutes({ keys: [{ tool: "cursor", key: KEY_B, name: "Cursor on sams-mbp" }] }));
    expect(await main(["connect", "--server", "https://jade.example.com", "--tools", "cursor", "--no-browser", "--json"], f.io)).toBe(0);
    const out = JSON.parse(f.stdout());
    expect(Object.keys(out).sort()).toEqual(["connected", "ok", "server", "skipped", "workspace"]);
    expect(out).toMatchObject({ ok: true, server: "https://jade.example.com", workspace: "Orbit", skipped: [] });
    expect(f.stdout()).not.toContain(KEY_B.slice(10));
  });

  it("Claude Code goes through `claude mcp add` at user scope, replacing an existing server only with --yes", async () => {
    const f = fakeIo(deviceRoutes({ keys: [{ tool: "claude-code", key: KEY_A, name: "Claude Code on sams-mbp" }] }), {
      which: (c) => c === "claude",
      run: async (cmd, args) => {
        f.runs.push({ cmd, args });
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    expect(await main(["connect", "--server", "https://jade.example.com", "--tools", "claude-code", "--yes", "--no-browser"], f.io)).toBe(0);
    const claude = f.runs.filter((r) => r.cmd === "claude" && r.args[0] === "mcp").map((r) => r.args.join(" "));
    expect(claude[0]).toBe("mcp get jade");
    expect(claude).toContain("mcp remove jade --scope user");
    expect(claude.some((a) => a.includes("--scope project"))).toBe(false);
    expect(claude.at(-1)).toBe(`mcp add --transport http jade https://jade.example.com/mcp --header Authorization: Bearer ${KEY_A} --scope user`);
  });
});

describe("jadectl connect: the cold-start offer", () => {
  const keys = [{ tool: "cursor", key: KEY_B, name: "Cursor on sams-mbp" }];
  const argv = ["connect", "--server", "https://jade.example.com/", "--tools", "cursor", "--no-browser"];
  const repoWorld = (over = {}) => {
    const f = fakeIo(
      [
        ...deviceRoutes({ keys }),
        ["GET /api/v1/projects", () => ({ body: { projects: [{ id: "p", key: "ORB", name: "Orbit" }] } })],
        ["POST /api/v1/projects/ORB/import", () => ({ status: 201, body: { memory: { created: [{}], updated: [] }, skipped: [] } })],
      ],
      over,
    );
    f.io.run = async (_cmd, args) => {
      const a = args.join(" ");
      if (a === "rev-parse --show-toplevel") return { code: 0, stdout: `${f.home}/orbit\n`, stderr: "" };
      if (a === "grep -n -I -w -E TODO|FIXME") return { code: 0, stdout: ".env:1:TODO\nsrc/a.ts:2:// TODO x\n", stderr: "" };
      return { code: 1, stdout: "", stderr: "" };
    };
    return f;
  };
  const imported = (f) => f.calls.some((c) => c.path.endsWith("/import"));

  it("without a terminal, or with only --yes, never imports: it prints the command", async () => {
    const f = repoWorld();
    expect(await main(argv, f.io)).toBe(0);
    expect(imported(f)).toBe(false);
    expect(f.stdout()).toContain("npx jadectl import");
    const g = repoWorld();
    expect(await main([...argv, "--yes"], g.io)).toBe(0);
    expect(imported(g)).toBe(false);
  });

  it("--import imports the repo into the matching project after connecting, sending no secret files; outside a repo it does nothing", async () => {
    const f = repoWorld();
    expect(await main([...argv, "--import"], f.io), f.stderr()).toBe(0);
    const imp = f.calls.find((c) => c.path === "/api/v1/projects/ORB/import");
    expect(imp.auth).toBe(`Bearer ${KEY_B}`);
    expect(imp.body.repo).toBe("orbit");
    expect(imp.body.todos).toEqual([{ path: "src/a.ts", line: 2, text: "// TODO x" }]);
    expect(f.stdout()).toContain("Imported orbit into ORB");
    const g = fakeIo(deviceRoutes({ keys }));
    expect(await main([...argv, "--import"], g.io)).toBe(0);
    expect(imported(g)).toBe(false);
  });

  it("in a terminal it asks [y/N]: Enter or n skips, y imports; --no-import never asks", async () => {
    const asked = [];
    const answer = (a) => async (q) => (asked.push(q), a);
    for (const [reply, expected] of [["", false], ["n", false], ["y", true]]) {
      const f = repoWorld({ isTTY: true, ask: answer(reply) });
      expect(await main(argv, f.io)).toBe(0);
      expect(imported(f)).toBe(expected);
    }
    expect(asked.every((q) => q.includes("[y/N]"))).toBe(true);
    const before = asked.length;
    const n = repoWorld({ isTTY: true, ask: answer("y") });
    expect(await main([...argv, "--no-import"], n.io)).toBe(0);
    expect(asked.length).toBe(before);
    expect(imported(n)).toBe(false);
  });

  it("with --json it never imports on a prompt and keeps stdout to one JSON object", async () => {
    const f = repoWorld({ isTTY: true, ask: async () => "y" });
    expect(await main([...argv, "--json"], f.io)).toBe(0);
    expect(imported(f)).toBe(false);
    expect(() => JSON.parse(f.stdout().trim())).not.toThrow();
  });
});
