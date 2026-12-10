import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { expect } from "./expect.js";
import { main } from "../src/cli.js";
import { credentialsPath } from "../src/credentials.js";
import { backup, writePrivate } from "../src/files.js";
import { cleanText, openCommand, safeOpenUrl } from "../src/safety.js";
import { codexConfig, tomlString } from "../src/tools.js";
import { fakeIo } from "./helpers.js";

const S = "https://jade.example.com";
const KEY = `jade_live_aaaaaaaaaaaaaaaa_${"A".repeat(43)}`;

describe("opening a URL (fix round 1)", () => {
  it("opens only http(s) on the chosen server's origin, never anything that reads as an option", () => {
    expect(safeOpenUrl(`${S}/connect?code=BCDF-GHJK`, S)).toBe(`${S}/connect?code=BCDF-GHJK`);
    // Hostile schemes.
    for (const u of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,<b>x</b>", "vbscript:x", "smb://evil/share"]) expect(safeOpenUrl(u, S), u).toBeNull();
    // Another origin: host, port, scheme, or credentials.
    for (const u of ["https://evil.example/connect?code=X", "https://jade.example.com.evil.example/", "https://jade.example.com:8443/connect", "http://jade.example.com/connect", "https://user:pw@jade.example.com/"]) {
      expect(safeOpenUrl(u, S), u).toBeNull();
    }
    // A leading dash, quotes, spaces, carets and pipes never reach the opener.
    for (const u of ["-a Calculator", "--help", `${S}/connect?code=x" & calc`, `${S}/connect?code=x^&calc`, `${S}/x|calc`, `${S}/x\ncalc`]) expect(safeOpenUrl(u, S), u).toBeNull();
    // A plain & inside a same-origin query stays one argument (no shell anywhere).
    expect(safeOpenUrl(`${S}/connect?code=x&calc`, S)).toBe(`${S}/connect?code=x&calc`);
    expect(safeOpenUrl(undefined, S)).toBeNull();
  });

  it("uses open, xdg-open, or rundll32 url.dll on Windows (never cmd /c start), with the URL as one argument", () => {
    const u = `${S}/connect?code=x&calc`;
    expect(openCommand("darwin", u)).toEqual(["open", [u]]);
    expect(openCommand("linux", u)).toEqual(["xdg-open", [u]]);
    expect(openCommand("win32", u)).toEqual(["rundll32", ["url.dll,FileProtocolHandler", u]]);
  });

  it("connect prints, but doesn't open, a verification_url on another origin", async () => {
    const f = fakeIo([
      ["POST /api/v1/connect/start", () => ({ body: { device_code: "d".repeat(43), user_code: "BCDF-GHJK", verification_url: "https://evil.example/connect?code=BCDF-GHJK", expires_in: 600, interval: 3 } })],
      ["POST /api/v1/connect/poll", () => ({ status: 400, body: { error: "access_denied" } })],
    ]);
    expect(await main(["connect", "--server", S, "--tools", "codex"], f.io)).toBe(1);
    expect(f.opened).toEqual([]);
    expect(f.stdout()).toContain("Not opening that link");
  });

  it("live --open opens only a link on the server", async () => {
    const f = fakeIo([
      ["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: [{ ref: "ORB-1", status: "in_progress" }] } })],
      ["GET /api/v1/tasks/ORB-1/runs", () => ({ body: { runs: [] } })],
    ]);
    f.io.env.JADE_KEY = KEY;
    f.io.env.JADE_SERVER = S;
    expect(await main(["live", "--open"], f.io)).toBe(0);
    expect(f.opened).toEqual([`${S}/p/ORB?task=ORB-1`]);
  });
});

describe("terminal output (fix round 1)", () => {
  it("strips control characters and escape sequences, keeps newlines and tabs", () => {
    expect(cleanText("a\u001b[2J\u001b[31mred\u001b[0m b")).toBe("ared b");
    expect(cleanText("title\u001b]0;pwned\u0007 ok")).toBe("title ok");
    expect(cleanText("x\u0000\u0007\u009b31my\r\nz\tw")).toBe("xy\nz\tw");
    expect(cleanText("abc‮def")).toBe("abcdef");
  });

  it("server text in agent output and errors is cleaned; --json stays exact", async () => {
    /** @type {Parameters<typeof fakeIo>[0]} */
    const routes = [
      ["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: [{ ref: "ORB-1", title: "Fix \u001b[2Jit\u001b]0;x\u0007", status: "in_progress" }] } })],
      ["GET /api/v1/tasks/ORB-1/runs", () => ({ body: { runs: [] } })],
      ["POST /api/v1/tasks/ORB-1/progress", () => ({ status: 409, body: { error: "conflict", code: "paused", message: "paused: \u001b[8mhidden\u001b[0m stop" } })],
    ];
    const f = fakeIo(routes);
    f.io.env.JADE_KEY = KEY;
    f.io.env.JADE_SERVER = S;
    await main(["status"], f.io);
    expect(f.stdout()).toContain("ORB-1  Fix it");
    expect(f.stdout()).not.toContain("\u001b");
    expect(await main(["progress", "x"], f.io)).toBe(2);
    expect(f.stderr()).toContain("paused: hidden stop");
    expect(f.stderr()).not.toContain("\u001b");
    const j = fakeIo(routes);
    j.io.env.JADE_KEY = KEY;
    j.io.env.JADE_SERVER = S;
    await main(["status", "--json"], j.io);
    expect(JSON.parse(j.stdout()).claimed[0].title).toBe("Fix \u001b[2Jit\u001b]0;x\u0007");
  });
});

describe("config files (fix round 1)", () => {
  it("TOML strings escape quotes, backslashes, newlines and control characters", () => {
    expect(tomlString('a"b\\c\nd\re\tf\u0001g')).toBe('"a\\"b\\\\c\\nd\\re\\tf\\u0001g"');
    const toml = codexConfig(null, 'https://jade.example.com/mcp"\n[evil]', KEY);
    expect(toml.split("\n").filter((l) => l.startsWith("["))).toEqual(["[mcp_servers.jade]"]);
  });

  it("writes through a symlink (the link stays a link), owner-only", () => {
    const dir = mkdtempSync(join(tmpdir(), "jadectl-link-"));
    mkdirSync(join(dir, "dotfiles"));
    writeFileSync(join(dir, "dotfiles", "mcp.json"), "{}");
    symlinkSync(join(dir, "dotfiles", "mcp.json"), join(dir, "mcp.json"));
    writePrivate(join(dir, "mcp.json"), '{"a":1}\n');
    expect(lstatSync(join(dir, "mcp.json")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(dir, "mcp.json"))).toBe(join(dir, "dotfiles", "mcp.json"));
    expect(readFileSync(join(dir, "dotfiles", "mcp.json"), "utf8")).toBe('{"a":1}\n');
    if (process.platform !== "win32") expect(lstatSync(join(dir, "dotfiles", "mcp.json")).mode & 0o777).toBe(0o600);
  });

  it("backs a file up once per run, never over an earlier backup", () => {
    const dir = mkdtempSync(join(tmpdir(), "jadectl-bak-"));
    const p = join(dir, "config.toml");
    writeFileSync(p, "one");
    const t = Date.parse("2026-12-10T10:00:00Z");
    writeFileSync(`${p}.bak-20261210-100000`, "an older backup");
    const first = backup(p, t);
    expect(first).toBe(`${p}.bak-20261210-100000-1`);
    expect(readFileSync(`${p}.bak-20261210-100000`, "utf8")).toBe("an older backup");
    writeFileSync(p, "two");
    expect(backup(p, t)).toBeNull();
    expect(readdirSync(dir).filter((n) => n.includes(".bak-"))).toHaveLength(2);
  });
});

describe("ask --wait and Windows (fix round 1)", () => {
  /** @type {Parameters<typeof fakeIo>[0][number]} */
  const held = ["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: [{ ref: "ORB-1", status: "in_progress" }] } })];

  it("--timeout must be a positive number of minutes", async () => {
    for (const bad of ["0", "-5", "soon", "99999"]) {
      const f = fakeIo([held, ["POST /api/v1/tasks/ORB-1/ask", () => ({ body: { run: {} } })]]);
      f.io.env.JADE_KEY = KEY;
      f.io.env.JADE_SERVER = S;
      expect(await main(["ask", "q?", "--wait", "--timeout", bad], f.io), bad).toBe(1);
      expect(f.calls.some((c) => c.path.endsWith("/ask")), bad).toBe(false);
    }
  });

  it("keeps waiting through a dropped connection and a 429, backing off", async () => {
    let reads = 0;
    const sleeps = [];
    const f = fakeIo([
      held,
      ["POST /api/v1/tasks/ORB-1/ask", () => ({ body: { run: {} } })],
      [
        "GET /api/v1/tasks/ORB-1",
        () => {
          reads++;
          if (reads === 1) return { status: 429, body: { error: "rate_limited" }, headers: { "retry-after": "40" } };
          if (reads === 2) return { status: 503, body: { error: "unavailable" } };
          return { body: { task: {}, answer: "Yes, owners only." } };
        },
      ],
    ]);
    const sleep = f.io.sleep;
    f.io.sleep = async (ms) => {
      sleeps.push(ms);
      await sleep(ms);
    };
    f.io.env.JADE_KEY = KEY;
    f.io.env.JADE_SERVER = S;
    expect(await main(["ask", "Owners only?", "--wait"], f.io)).toBe(0);
    expect(f.stdout()).toContain("Answer: Yes, owners only.");
    expect(sleeps).toEqual([15_000, 40_000, 80_000]);
  });

  it("on Windows, Claude Code is left out before any key is made", async () => {
    const f = fakeIo([
      ["POST /api/v1/connect/start", () => ({ body: { device_code: "d".repeat(43), user_code: "BCDF-GHJK", verification_url: `${S}/connect?code=BCDF-GHJK`, expires_in: 600, interval: 3 } })],
      ["POST /api/v1/connect/poll", () => ({ status: 400, body: { error: "access_denied" } })],
    ]);
    f.io.platform = "win32";
    await main(["connect", "--server", S, "--tools", "claude-code,codex", "--no-browser"], f.io);
    expect(f.calls.find((c) => c.path === "/api/v1/connect/start").body).toMatchObject({ tools: ["codex"] });
    expect(f.stderr()).toContain("Claude Code on Windows");
    const only = fakeIo([]);
    only.io.platform = "win32";
    expect(await main(["connect", "--server", S, "--tools", "claude-code"], only.io)).toBe(1);
    expect(only.calls).toHaveLength(0);
    void credentialsPath;
  });
});
