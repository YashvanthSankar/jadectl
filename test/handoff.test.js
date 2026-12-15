import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { expect } from "./expect.js";
import { main } from "../src/cli.js";
import { credentialsPath } from "../src/credentials.js";
import { childEnv, handoffPrompt, shellWord } from "../src/handoff.js";
import { fakeIo } from "./helpers.js";

const S = "https://jade.example.com";
// Built at runtime: no literal token in the repo (secret scanners and push protection skip it).
const fake = (c) => ["jade", "live", c.toLowerCase().repeat(16), c.repeat(43)].join("_");
const KEY_CC = fake("C");
const KEY_CX = fake("X");
const KEY_CU = fake("U");
const task = (ref, extra = {}) => ({ ref, title: `Task ${ref}`, status: "in_progress", ...extra });

/**
 * A machine where `connect` saved keys for the given tools and wrote their configs.
 * @param {Parameters<typeof fakeIo>[0]} routes
 * @param {{ tools?: Record<string, string>, codexConfig?: boolean, cursorConfig?: boolean, env?: Record<string, string>, which?: string[], tty?: boolean }} [o]
 */
function world(routes, o = {}) {
  /** @type {{ cmd: string, args: string[], env: Record<string, string | undefined> }[]} */
  const spawned = [];
  const f = fakeIo(routes, {
    which: (c) => (o.which ?? []).includes(c),
    isTTY: o.tty ?? false,
    spawnInteractive: async (cmd, args, opts) => {
      spawned.push({ cmd, args, env: opts.env });
      return 0;
    },
  });
  Object.assign(f.io.env, o.env ?? {});
  const tools = o.tools ?? { "claude-code": KEY_CC, codex: KEY_CX };
  mkdirSync(join(f.home, ".config", "jadectl"), { recursive: true });
  writeFileSync(credentialsPath(f.io), JSON.stringify({ version: 1, default: S, servers: { [S]: { keys: Object.fromEntries(Object.entries(tools).map(([t, key]) => [t, { key }])) } } }));
  if (o.codexConfig ?? true) {
    mkdirSync(join(f.home, ".codex"), { recursive: true });
    writeFileSync(join(f.home, ".codex", "config.toml"), `model = "x"\n\n[mcp_servers.jade]\nurl = "${S}/mcp"\n`);
  }
  if (o.cursorConfig) {
    mkdirSync(join(f.home, ".cursor"), { recursive: true });
    writeFileSync(join(f.home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { jade: { url: `${S}/mcp` } } }));
  }
  return { ...f, spawned };
}
/** /agents/me/tasks per key: what each key holds. */
const holds = (byKey) => ["GET /api/v1/agents/me/tasks", (c) => ({ body: { tasks: (byKey[c.auth.replace("Bearer ", "")] ?? []).map((r) => task(r)) } })];
const run = async (f, ...argv) => main(argv, f.io);
/** Every key on this machine, so a test can check none of them leaked (whole, or its secret part). */
const ALL_KEYS = [KEY_CC, KEY_CX, KEY_CU];
const noKeyIn = (s) => ALL_KEYS.every((k) => !s.includes(k) && !s.includes(k.split("_")[3]));

describe("jadectl handoff", () => {
  it("saves the checkpoint, releases Claude Code's claim with a note, and prints the Codex command (no key in it)", async () => {
    const f = world([
      holds({ [KEY_CC]: ["ORB-12"] }),
      ["POST /api/v1/tasks/ORB-12/checkpoint", () => ({ status: 201, body: { checkpoint: { id: "n1" } } })],
      ["POST /api/v1/tasks/ORB-12/release", () => ({ body: { task: task("ORB-12", { status: "todo" }) } })],
    ]);
    expect(await run(f, "handoff", "--to", "codex", "--done", "Wrote the failing test", "--next", "Fix the handler")).toBe(0);
    const cp = f.calls.find((c) => c.path.endsWith("/checkpoint"));
    expect(cp.auth).toBe(`Bearer ${KEY_CC}`);
    expect(cp.body).toEqual({ done: "Wrote the failing test", next: "Fix the handler" });
    const rel = f.calls.find((c) => c.path.endsWith("/release"));
    expect(rel.auth).toBe(`Bearer ${KEY_CC}`);
    expect(rel.body.note).toContain("Handed off from Claude Code to Codex");
    // Checkpoint before release.
    expect(f.calls.indexOf(cp)).toBeLessThan(f.calls.indexOf(rel));
    const out = f.stdout();
    expect(out).toContain("Checkpoint saved on ORB-12.");
    expect(out).toContain("Released ORB-12 from Claude Code");
    expect(out).toContain("npx jadectl claim ORB-12");
    expect(out).toContain(`codex "Continue Jade task ORB-12.`);
    expect(noKeyIn(out + f.stderr())).toBe(true);
    expect(f.spawned).toHaveLength(0);
  });

  it("--json gives one object with the command as an argument array; the Done/Next text never goes into argv", async () => {
    const f = world(
      [holds({ [KEY_CC]: ["ORB-12"] }), ["POST /api/v1/tasks/ORB-12/checkpoint", () => ({ status: 201, body: { checkpoint: { id: "n1" } } })], ["POST /api/v1/tasks/ORB-12/release", () => ({ body: {} })]],
      { which: ["jadectl"] },
    );
    expect(await run(f, "handoff", "ORB-12", "--to", "codex", "--next", "Ship it $(rm -rf ~)", "--json")).toBe(0);
    const j = JSON.parse(f.stdout());
    expect(j).toMatchObject({ ok: true, task: "ORB-12", from: "claude-code", to: "codex", claim: "released", connected: true, ran: false });
    expect(j.command).toEqual({ cmd: "codex", args: [handoffPrompt("ORB-12", "jadectl")] });
    expect(JSON.stringify(j.command)).not.toContain("rm -rf");
    expect(j.commandLine).not.toContain("rm -rf");
    // Only --next: done is filled in, next is the person's.
    expect(f.calls.find((c) => c.path.endsWith("/checkpoint")).body).toEqual({ done: "Handed off to Codex with jadectl handoff.", next: "Ship it $(rm -rf ~)" });
    expect(noKeyIn(f.stdout())).toBe(true);
  });

  it("without --done or --next it saves no checkpoint; claude and cursor get their own commands", async () => {
    const f = world([holds({ [KEY_CX]: ["LUM-3"] }), ["POST /api/v1/tasks/LUM-3/release", () => ({ body: {} })]], { tools: { "claude-code": KEY_CC, codex: KEY_CX, cursor: KEY_CU }, cursorConfig: true });
    expect(await run(f, "handoff", "--to", "claude", "--json")).toBe(0);
    expect(f.calls.some((c) => c.path.endsWith("/checkpoint"))).toBe(false);
    const j = JSON.parse(f.stdout());
    expect(j).toMatchObject({ task: "LUM-3", from: "codex", to: "claude-code", claim: "released" });
    expect(j.command.cmd).toBe("claude");
    expect(f.calls.find((c) => c.path.endsWith("/release")).auth).toBe(`Bearer ${KEY_CX}`);

    const g = world([holds({ [KEY_CC]: ["LUM-3"] }), ["POST /api/v1/tasks/LUM-3/release", () => ({ body: {} })]], { tools: { "claude-code": KEY_CC, cursor: KEY_CU }, cursorConfig: true });
    expect(await run(g, "handoff", "--to", "cursor")).toBe(0);
    expect(g.stdout()).toContain(`cursor-agent "Continue Jade task LUM-3.`);
    expect(noKeyIn(g.stdout() + g.stderr())).toBe(true);
  });

  it("to the same tool keeps the claim (no release)", async () => {
    const f = world([holds({ [KEY_CC]: ["ORB-12"] })]);
    expect(await run(f, "handoff", "ORB-12", "--to", "claude", "--json")).toBe(0);
    expect(JSON.parse(f.stdout())).toMatchObject({ claim: "kept", from: "claude-code", to: "claude-code" });
    expect(f.calls.some((c) => c.path.endsWith("/release"))).toBe(false);
  });

  it("with no ref it says plainly when it can't tell, or which tasks are held", async () => {
    const none = world([holds({})]);
    expect(await run(none, "handoff", "--to", "codex")).toBe(1);
    expect(none.stderr()).toContain("No key on this machine holds a task right now, so jadectl can't tell. Pass its ref");

    const two = world([holds({ [KEY_CC]: ["ORB-12", "LUM-3"] })]);
    expect(await run(two, "handoff", "--to", "codex", "--json")).toBe(1);
    expect(JSON.parse(two.stdout())).toMatchObject({ ok: false, error: "usage" });
    expect(JSON.parse(two.stdout()).message).toContain("ORB-12 (Claude Code), LUM-3 (Claude Code)");

    // One held by the receiving tool, one by another: the other one is the one to move.
    const mixed = world([holds({ [KEY_CC]: ["ORB-12"], [KEY_CX]: ["LUM-3"] }), ["POST /api/v1/tasks/ORB-12/release", () => ({ body: {} })]]);
    expect(await run(mixed, "handoff", "--to", "codex", "--json")).toBe(0);
    expect(JSON.parse(mixed.stdout()).task).toBe("ORB-12");
  });

  it("when the other tool isn't connected: checkpoint saved, claim kept, prints `npx jadectl connect`, exit 2", async () => {
    const f = world([holds({ [KEY_CC]: ["ORB-12"] }), ["POST /api/v1/tasks/ORB-12/checkpoint", () => ({ status: 201, body: { checkpoint: { id: "n1" } } })]], { tools: { "claude-code": KEY_CC } });
    expect(await run(f, "handoff", "--to", "codex", "--done", "Half done", "--run")).toBe(2);
    expect(f.calls.some((c) => c.path.endsWith("/checkpoint"))).toBe(true);
    expect(f.calls.some((c) => c.path.endsWith("/release"))).toBe(false);
    const out = f.stdout();
    expect(out).toContain("Codex isn't connected to Jade on this machine");
    expect(out).toContain("The claim stays with Claude Code.");
    expect(out).toContain("  npx jadectl connect");
    expect(out).toContain("  jadectl handoff ORB-12 --to codex");
    expect(f.spawned).toHaveLength(0);

    // A saved key but no Jade server in Codex's config counts as not connected too.
    const g = world([holds({ [KEY_CC]: ["ORB-12"] })], { codexConfig: false });
    expect(await run(g, "handoff", "--to", "codex", "--json")).toBe(2);
    expect(JSON.parse(g.stdout())).toMatchObject({ ok: false, error: "not_connected", claim: "kept", nextCommands: ["npx jadectl connect", "jadectl handoff ORB-12 --to codex"] });
  });

  it("a task no key here holds: checks it, moves no claim, refuses a closed one", async () => {
    const f = world([holds({}), ["GET /api/v1/tasks/ORB-12", () => ({ body: { task: task("ORB-12", { status: "todo", assigneeAgentKeyId: null }) } })]]);
    expect(await run(f, "handoff", "orb-12", "--to", "codex", "--json")).toBe(0);
    expect(JSON.parse(f.stdout())).toMatchObject({ ok: true, task: "ORB-12", claim: "none", from: null });

    const closed = world([holds({}), ["GET /api/v1/tasks/ORB-12", () => ({ body: { task: task("ORB-12", { status: "done" }) } })]]);
    expect(await run(closed, "handoff", "ORB-12", "--to", "codex")).toBe(1);
    expect(closed.stderr()).toContain("ORB-12 is done");

    const elsewhere = world([holds({}), ["GET /api/v1/tasks/ORB-12", () => ({ body: { task: task("ORB-12", { assigneeAgentKeyId: "k-other" }) } })]]);
    expect(await run(elsewhere, "handoff", "ORB-12", "--to", "codex")).toBe(0);
    expect(elsewhere.stdout()).toContain("Another agent holds ORB-12.");
  });

  it("--run starts the tool with an argument array, no shell, and an env without JADE_KEY or Claude Code's markers", async () => {
    const f = world([holds({ [KEY_CC]: ["ORB-12"] }), ["POST /api/v1/tasks/ORB-12/release", () => ({ body: {} })]], { which: ["codex"], tty: true, env: { CLAUDECODE: "1", PATH: "/bin" } });
    expect(await run(f, "handoff", "--to", "codex", "--run")).toBe(0);
    expect(f.spawned).toHaveLength(1);
    const s = f.spawned[0];
    expect(s.cmd).toBe("codex");
    expect(s.args).toEqual([handoffPrompt("ORB-12", "npx jadectl")]);
    expect(s.env.CLAUDECODE).toBeUndefined();
    expect(s.env.PATH).toBe("/bin");
    expect(noKeyIn(JSON.stringify(s))).toBe(true);
    expect(f.stdout()).toContain("Starting Codex:");

    expect(childEnv({ JADE_KEY: KEY_CC, CODEX_HOME: "/c", CLAUDECODE: "1" }, "codex")).toEqual({ CODEX_HOME: "/c" });
    expect(childEnv({ CODEX_HOME: "/c", CLAUDECODE: "1" }, "cursor")).toEqual({});
    expect(childEnv({ CLAUDECODE: "1" }, "claude-code")).toEqual({ CLAUDECODE: "1" });
  });

  it("with JADE_KEY set it uses that key, and --run never passes it on to the other tool", async () => {
    const f = world([holds({ [KEY_CU]: ["ORB-12"] }), ["POST /api/v1/tasks/ORB-12/release", () => ({ body: {} })]], { which: ["codex"], tty: true, env: { JADE_KEY: KEY_CU, PATH: "/bin" } });
    expect(await run(f, "handoff", "--to", "codex", "--as", "cursor", "--run")).toBe(0);
    expect(f.calls.find((c) => c.path.endsWith("/release")).auth).toBe(`Bearer ${KEY_CU}`);
    expect(f.spawned).toHaveLength(1);
    expect(f.spawned[0].env.JADE_KEY).toBeUndefined();
    expect(noKeyIn(JSON.stringify(f.spawned[0]) + f.stdout() + f.stderr())).toBe(true);
  });

  it("--run refuses without a terminal, on Windows, or when the tool isn't on PATH (and still prints the command)", async () => {
    const routes = [holds({ [KEY_CC]: ["ORB-12"] }), ["POST /api/v1/tasks/ORB-12/release", () => ({ body: {} })]];
    const noTty = world(routes, { which: ["codex"] });
    expect(await run(noTty, "handoff", "--to", "codex", "--run")).toBe(1);
    expect(noTty.stderr()).toContain("--run needs a terminal");
    expect(noTty.stdout()).toContain(`codex "Continue Jade task ORB-12.`);
    const missing = world(routes, { tty: true });
    expect(await run(missing, "handoff", "--to", "codex", "--run")).toBe(1);
    expect(missing.stderr()).toContain("`codex` isn't on your PATH");
    const win = world(routes, { tty: true, which: ["codex"] });
    win.io.platform = "win32";
    expect(await run(win, "handoff", "--to", "codex", "--run")).toBe(1);
    expect(win.stderr()).toContain("Windows");
    for (const x of [noTty, missing, win]) expect(x.spawned).toHaveLength(0);
  });

  it("checks its arguments; a paused run is exit 2; --help explains it", async () => {
    const f = world([holds({ [KEY_CC]: ["ORB-12"] })]);
    expect(await run(f, "handoff", "ORB-12")).toBe(1);
    expect(f.stderr()).toContain("--to codex, claude or cursor");
    expect(await run(f, "handoff", "ORB-12", "--to", "vim")).toBe(1);
    expect(await run(f, "handoff", "not a ref", "--to", "codex")).toBe(1);
    expect(f.stderr()).toContain("isn't a task ref");

    const p = world([holds({ [KEY_CC]: ["ORB-12"] }), ["POST /api/v1/tasks/ORB-12/release", () => ({ status: 409, body: { error: "conflict", code: "paused", message: "paused: stop work on ORB-12 and wait, a person paused you" } })]]);
    expect(await run(p, "handoff", "--to", "codex")).toBe(2);

    const none = fakeIo([]);
    expect(await main(["handoff", "--to", "codex"], none.io)).toBe(1);
    expect(none.stderr()).toContain("npx jadectl connect");

    const h = fakeIo([]);
    expect(await main(["handoff", "--help"], h.io)).toBe(0);
    expect(h.stdout()).toContain("Usage: jadectl handoff [REF] --to codex|claude|cursor");
    expect(h.stdout()).toContain("needs no model");
  });

  it("shows commands the way a person types them, and the prompt holds no shell characters", () => {
    expect(shellWord("codex")).toBe("codex");
    expect(shellWord("Jade's task")).toBe(`"Jade's task"`);
    expect(shellWord(`say "hi" $x`)).toBe(`'say "hi" $x'`);
    expect(handoffPrompt("ORB-12")).not.toMatch(/["$`\\!]/);
  });
});
