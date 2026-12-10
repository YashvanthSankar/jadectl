import { mkdirSync, writeFileSync } from "node:fs";
import { describe, it } from "node:test";
import { expect } from "./expect.js";
import { main } from "../src/cli.js";
import { matchProject } from "../src/agent.js";
import { credentialsPath, toolFromEnv } from "../src/credentials.js";
import { fakeIo } from "./helpers.js";

const S = "https://jade.example.com";
const KEY_CC = `jade_live_cccccccccccccccc_${"C".repeat(43)}`;
const KEY_CX = `jade_live_xxxxxxxxxxxxxxxx_${"X".repeat(43)}`;
const ORB = { id: "p-orb", key: "ORB", name: "Orbit app" };
const LUM = { id: "p-lum", key: "LUM", name: "Lumen" };
const task = (ref, extra = {}) => ({ ref, title: `Task ${ref}`, description: "Do the thing.", status: "in_progress", projectId: "p-orb", priority: 2, assigneeUserId: null, assigneeAgentKeyId: null, ...extra });

/** @typedef {Parameters<typeof fakeIo>[0]} Routes */
/**
 * A world where `connect` already saved keys for Claude Code and Codex.
 * @param {Routes} routes
 * @param {Record<string, string>} [env]
 */
function world(routes, env = { CLAUDECODE: "1" }) {
  const f = fakeIo(routes);
  Object.assign(f.io.env, env);
  mkdirSync(`${f.home}/.config/jadectl`, { recursive: true });
  writeFileSync(credentialsPath(f.io), JSON.stringify({ version: 1, default: S, servers: { [S]: { keys: { "claude-code": { key: KEY_CC }, codex: { key: KEY_CX } } } } }));
  return f;
}
/** @returns {Routes[number]} */
const held = (...refs) => ["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: refs.map((r) => task(r)) } })];
const run = async (f, ...argv) => main(argv, f.io);

describe("which key", () => {
  it("picks the tool from the environment, --as overrides, JADE_KEY wins; with no key it says to run connect and exits 1", async () => {
    expect(toolFromEnv({ CLAUDECODE: "1" })).toBe("claude-code");
    expect(toolFromEnv({ CODEX_SANDBOX: "seatbelt" })).toBe("codex");
    expect(toolFromEnv({ CURSOR_TRACE_ID: "x" })).toBe("cursor");
    expect(toolFromEnv({})).toBeNull();

    const f = world([held("ORB-1"), ["POST /api/v1/tasks/ORB-1/progress", () => ({ body: { run: {} } })]], { CODEX_HOME: "/x" });
    expect(await run(f, "progress", "hi")).toBe(0);
    expect(f.calls.every((c) => c.auth === `Bearer ${KEY_CX}`)).toBe(true);
    expect(await run(f, "progress", "hi", "--as", "claude-code")).toBe(0);
    expect(f.calls.at(-1).auth).toBe(`Bearer ${KEY_CC}`);
    f.io.env.JADE_KEY = "jade_live_envenvenvenvenven_" + "E".repeat(43);
    expect(await run(f, "progress", "hi", "--task", "ORB-1")).toBe(0);
    expect(f.calls.at(-1).auth).toBe(`Bearer ${f.io.env.JADE_KEY}`);

    const none = fakeIo([]);
    expect(await main(["next"], none.io)).toBe(1);
    expect(none.stderr()).toContain("Run `npx jadectl connect` once (a person approves it).");
    expect(none.calls).toHaveLength(0);
    const nj = fakeIo([]);
    expect(await main(["status", "--json"], nj.io)).toBe(1);
    expect(JSON.parse(nj.stdout())).toMatchObject({ ok: false, error: "no_key" });
  });
});

describe("jadectl next", () => {
  it("claims what /agents/me/next offers and prints the task, its checkpoint and memory", async () => {
    const f = world([
      ["GET /api/v1/projects", () => ({ body: { projects: [ORB, LUM] } })],
      ["GET /api/v1/agents/me/next", () => ({ body: { task: task("LUM-3", { projectId: "p-lum", status: "todo" }), source: "unassigned" } })],
      [
        "POST /api/v1/tasks/LUM-3/claim",
        () => ({
          body: {
            task: task("LUM-3", { title: "Fix the login redirect" }),
            runId: "run-1",
            checkpoint: { data: { done: "Wrote the test", next: "Fix the handler" } },
            memory: { entries: [{ kind: "rule", text: "Run npm test before pushing" }] },
          },
        }),
      ],
    ]);
    expect(await run(f, "next")).toBe(0);
    const out = f.stdout();
    expect(out).toContain("LUM-3  Fix the login redirect");
    expect(out).toContain("Next: Fix the handler");
    expect(out).toContain("[rule] Run npm test before pushing");
    expect(f.calls.find((c) => c.path === "/api/v1/agents/me/next?includeUnassigned=true")).toBeTruthy();
    expect(f.calls.find((c) => c.path.endsWith("/claim")).body).toMatchObject({ client: "Claude Code" });
  });

  it("--project picks from that project, its own tasks first, then free to-do ones by priority; nothing → exit 0", async () => {
    const f = world([
      ["GET /api/v1/projects", () => ({ body: { projects: [ORB, LUM] } })],
      ["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: [] } })],
      ["GET /api/v1/tasks", (c) => (c.path.includes("projectKey=ORB") ? { body: { tasks: [task("ORB-1", { status: "todo", priority: 1 }), task("ORB-2", { status: "todo", priority: 4 }), task("ORB-3", { status: "todo", assigneeUserId: "u" })] } } : undefined)],
      ["POST /api/v1/tasks/ORB-2/claim", () => ({ status: 409, body: { error: "conflict", code: "claimed" } })],
      ["POST /api/v1/tasks/ORB-1/claim", () => ({ body: { task: task("ORB-1"), runId: "r" } })],
    ]);
    expect(await run(f, "next", "--project", "orb", "--json")).toBe(0);
    expect(JSON.parse(f.stdout())).toMatchObject({ ok: true, task: { ref: "ORB-1" }, runId: "r" });
    expect(f.calls.filter((c) => c.path.endsWith("/claim")).map((c) => c.path)).toEqual(["/api/v1/tasks/ORB-2/claim", "/api/v1/tasks/ORB-1/claim"]);

    const empty = world([["GET /api/v1/projects", () => ({ body: { projects: [ORB] } })], ["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: [] } })], ["GET /api/v1/tasks", () => ({ body: { tasks: [] } })]]);
    expect(await run(empty, "next", "--project", "ORB")).toBe(0);
    expect(empty.stdout()).toContain("Nothing to do in ORB");
    expect(await run(empty, "next", "--project", "NOPE")).toBe(1);
  });

  it("prefers the project matching this git repo when exactly one does", async () => {
    expect(matchProject([ORB, LUM], ["orbit-app", "orbit-app"])).toEqual(ORB);
    expect(matchProject([ORB, LUM], ["lum"])).toEqual(LUM);
    expect(matchProject([ORB, { id: "x", key: "ORBX", name: "Orbit app" }], ["orbit-app"])).toBeNull();
    expect(matchProject([ORB, LUM], ["website"])).toBeNull();
    const f = world([
      ["GET /api/v1/projects", () => ({ body: { projects: [ORB, LUM] } })],
      ["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: [] } })],
      ["GET /api/v1/tasks", (c) => (c.path.includes("projectKey=ORB") ? { body: { tasks: [task("ORB-9", { status: "todo" })] } } : undefined)],
      ["POST /api/v1/tasks/ORB-9/claim", () => ({ body: { task: task("ORB-9") } })],
    ]);
    f.io.run = async (cmd, args) => {
      if (cmd === "git" && args[0] === "remote") return { code: 0, stdout: "git@github.com:sam/orbit-app.git\n", stderr: "" };
      if (cmd === "git" && args[1] === "--show-toplevel") return { code: 0, stdout: "/work/orbit-app\n", stderr: "" };
      if (cmd === "git") return { code: 0, stdout: "feat/x\n", stderr: "" };
      return { code: 1, stdout: "", stderr: "" };
    };
    expect(await run(f, "next")).toBe(0);
    expect(f.calls.find((c) => c.path.endsWith("/claim")).body).toEqual({ client: "Claude Code", repo: "orbit-app", branch: "feat/x" });
  });

  it("nothing anywhere: 'Nothing to do right now.', exit 0", async () => {
    const f = world([["GET /api/v1/projects", () => ({ body: { projects: [] } })], ["GET /api/v1/agents/me/next", () => ({ body: { task: null, source: null } })]]);
    expect(await run(f, "next")).toBe(0);
    expect(f.stdout()).toContain("Nothing to do right now.");
  });
});

describe("the task commands", () => {
  it("claim, progress, checkpoint, done and release send the API's bodies to the one held task", async () => {
    const f = world([
      held("ORB-4"),
      ["POST /api/v1/tasks/ORB-7/claim", () => ({ body: { task: task("ORB-7") } })],
      ["POST /api/v1/tasks/ORB-4/progress", () => ({ body: { run: {} } })],
      ["POST /api/v1/tasks/ORB-4/checkpoint", () => ({ status: 201, body: { checkpoint: { id: "n" } } })],
      ["POST /api/v1/tasks/ORB-4/notes", () => ({ status: 201, body: {} })],
      ["POST /api/v1/tasks/ORB-4/complete", () => ({ body: { task: task("ORB-4", { status: "done" }) } })],
      ["POST /api/v1/tasks/ORB-4/release", () => ({ body: {} })],
    ]);
    expect(await run(f, "claim", "orb-7")).toBe(0);
    expect(await run(f, "progress", "Running", "the", "auth", "tests")).toBe(0);
    expect(f.calls.find((c) => c.path.endsWith("/progress")).body).toEqual({ note: "Running the auth tests", client: "Claude Code" });
    expect(await run(f, "checkpoint", "--done", "Tests pass", "--next", "Open the PR", "--files", "a.ts, b.ts", "--blockers", "none")).toBe(0);
    expect(f.calls.find((c) => c.path.endsWith("/checkpoint")).body).toEqual({ done: "Tests pass", next: "Open the PR", files: ["a.ts", "b.ts"], blockers: "none" });
    expect(await run(f, "done", "--note", "PR #12")).toBe(0);
    const order = f.calls.map((c) => c.path).filter((p) => p.endsWith("/notes") || p.endsWith("/complete"));
    expect(order).toEqual(["/api/v1/tasks/ORB-4/notes", "/api/v1/tasks/ORB-4/complete"]);
    expect(f.calls.find((c) => c.path.endsWith("/notes")).body).toEqual({ text: "PR #12" });
    expect(await run(f, "release", "--note", "Blocked on copy")).toBe(0);
    expect(f.calls.find((c) => c.path.endsWith("/release")).body).toEqual({ note: "Blocked on copy" });
    expect(f.stdout()).toContain("Done: ORB-4");
  });

  it("with no held task, or several, asks for --task (exit 1); checkpoint without --done is a usage error", async () => {
    const none = world([held()]);
    expect(await run(none, "progress", "x")).toBe(1);
    expect(none.stderr()).toContain("Pass --task <REF>");
    const two = world([held("ORB-1", "ORB-2")]);
    expect(await run(two, "done")).toBe(1);
    expect(two.stderr()).toContain("ORB-1, ORB-2");
    const f = world([held("ORB-1")]);
    expect(await run(f, "checkpoint", "--next", "x")).toBe(1);
  });

  it("a paused run exits 2 with the person's words; a revoked key says to run connect", async () => {
    const f = world([held("ORB-1"), ["POST /api/v1/tasks/ORB-1/progress", () => ({ status: 409, body: { error: "conflict", code: "paused", message: "paused: stop work on ORB-1" } })]]);
    expect(await run(f, "progress", "x")).toBe(2);
    expect(f.stderr()).toContain("paused: stop work on ORB-1");
    const r = world([["GET /api/v1/agents/me/tasks", () => ({ status: 401, body: { error: "unauthorized" } })]]);
    expect(await run(r, "status", "--json")).toBe(1);
    const out = JSON.parse(r.stdout());
    expect(out).toMatchObject({ ok: false, status: 401 });
    expect(out.message).toContain("npx jadectl connect");
  });
});

describe("jadectl ask", () => {
  it("asks and exits 2 (waiting); --wait polls the task until the answer comes, then prints it", async () => {
    const f = world([held("ORB-1"), ["POST /api/v1/tasks/ORB-1/ask", () => ({ body: { run: {} } })]]);
    expect(await run(f, "ask", "Owners", "only?")).toBe(2);
    expect(f.calls.find((c) => c.path.endsWith("/ask")).body).toEqual({ question: "Owners only?" });

    let reads = 0;
    const w = world([
      held("ORB-1"),
      ["POST /api/v1/tasks/ORB-1/ask", () => ({ body: { run: {} } })],
      ["GET /api/v1/tasks/ORB-1", () => ({ body: { task: task("ORB-1"), answer: ++reads < 3 ? null : "Only the owner for now." } })],
    ]);
    expect(await run(w, "ask", "Owners only?", "--wait", "--json")).toBe(0);
    expect(JSON.parse(w.stdout())).toMatchObject({ ok: true, answer: "Only the owner for now." });
    expect(reads).toBe(3);

    const t = world([held("ORB-1"), ["POST /api/v1/tasks/ORB-1/ask", () => ({ body: { run: {} } })], ["GET /api/v1/tasks/ORB-1", () => ({ body: { task: task("ORB-1"), answer: null } })]]);
    expect(await run(t, "ask", "x", "--wait", "--timeout", "1")).toBe(2);
  });
});

describe("jadectl status and live", () => {
  it("status lists held tasks with lease left and questions waiting (exit 2 when a person is needed)", async () => {
    const f = world([
      ["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: [task("ORB-1"), task("ORB-5", { status: "todo" })] } })],
      [
        "GET /api/v1/tasks/ORB-1/runs",
        () => ({ body: { runs: [{ id: "run-1", endedAt: null, state: "waiting_on_you", leaseExpiresAt: "2026-12-10T11:30:00Z", question: "Owners only?", answeredAt: null, lastNote: "Wiring the API" }] } }),
      ],
    ]);
    expect(await run(f, "status")).toBe(2);
    const out = f.stdout();
    expect(out).toContain("ORB-1  Task ORB-1");
    expect(out).toContain("lease 1h 30m left");
    expect(out).toContain("waiting on the person: Owners only?");
    expect(out).toContain("Assigned and waiting: ORB-5");
  });

  it("live prints the task link, or the run page when the server has it; --open opens it", async () => {
    /** @type {Routes} */
    const routes = [held("ORB-1"), ["GET /api/v1/tasks/ORB-1/runs", () => ({ body: { runs: [{ id: "run-1", endedAt: null }] } })]];
    const f = world([...routes, ["HEAD /agents/runs/run-1", () => ({ status: 404 })]]);
    expect(await run(f, "live")).toBe(0);
    expect(f.stdout()).toBe(`Live: ${S}/p/ORB?task=ORB-1 (updates as I work)\n`);
    expect(f.opened).toEqual([]);

    const g = world([...routes, ["HEAD /agents/runs/run-1", () => ({ status: 200 })]]);
    expect(await run(g, "live", "--open", "--json")).toBe(0);
    expect(JSON.parse(g.stdout())).toEqual({ ok: true, task: "ORB-1", url: `${S}/agents/runs/run-1` });
    expect(g.opened).toEqual([`${S}/agents/runs/run-1`]);
  });

  it("agent-guide prints the paste-in lines", async () => {
    const f = fakeIo([]);
    expect(await main(["agent-guide"], f.io)).toBe(0);
    for (const s of ["jadectl next", "jadectl progress", "jadectl checkpoint", "jadectl ask", "jadectl live"]) expect(f.stdout()).toContain(s);
  });
});

describe("the docs", () => {
  it("the README shows exactly what `jadectl agent-guide` prints", async () => {
    const { readFileSync } = await import("node:fs");
    const { AGENT_GUIDE } = await import("../src/guide.js");
    const md = readFileSync(new URL("../README.md", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(md).toContain(`\`\`\`markdown\n${AGENT_GUIDE}\n\`\`\``);
  });
});
