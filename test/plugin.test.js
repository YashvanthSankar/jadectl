import { describe, it } from "node:test";
import { expect } from "./expect.js";
import { main } from "../src/cli.js";
import { PLUGIN_ID, insideClaude } from "../src/plugin.js";
import { fakeIo } from "./helpers.js";

const KEY = `jade_live_aaaaaaaaaaaaaaaa_${"A".repeat(43)}`;
const SERVER = "https://jade.example.com";
const ADD = "plugin marketplace add YashvanthSankar/jade-plugin";
const INSTALL = `plugin install ${PLUGIN_ID} --scope user`;

/** A machine already connected for Claude Code (so `connect` goes straight to the plugin offer). */
function connected(over = {}, results = {}) {
  const f = fakeIo([["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: [] } })]], {
    which: (c) => c === "claude",
    run: async (cmd, args) => {
      f.runs.push({ cmd, args });
      return results[args.join(" ")] ?? { code: 0, stdout: "", stderr: "" };
    },
    ...over,
  });
  f.io.env.JADE_SERVER = SERVER;
  return f;
}
async function seed(f) {
  const { saveKeys } = await import("../src/credentials.js");
  saveKeys(f.io, SERVER, "Orbit", [{ tool: "claude-code", key: KEY, name: "Claude Code" }]);
}
const claudeRuns = (f) => f.runs.filter((r) => r.cmd === "claude").map((r) => r.args.join(" "));

describe("connect offers the Jade plugin for Claude Code", () => {
  it("asks, and installs on yes: marketplace add, then install at user scope", async () => {
    const asked = [];
    const f = connected({ isTTY: true, ask: async (q) => (asked.push(q), "") });
    await seed(f);
    expect(await main(["connect", "--tools", "claude-code"], f.io)).toBe(0);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("[Y/n]");
    expect(claudeRuns(f)).toEqual(["plugin list --json", ADD, INSTALL]);
    expect(f.stdout()).toContain("Jade plugin installed");
  });

  it("installs without asking with --yes", async () => {
    const asked = [];
    const f = connected({ isTTY: true, ask: async (q) => (asked.push(q), "n") });
    await seed(f);
    expect(await main(["connect", "--tools", "claude-code", "--yes"], f.io)).toBe(0);
    expect(asked).toHaveLength(0);
    expect(claudeRuns(f)).toEqual(["plugin list --json", ADD, INSTALL]);
  });

  it("on no: installs nothing and prints the commands", async () => {
    const f = connected({ isTTY: true, ask: async () => "n" });
    await seed(f);
    expect(await main(["connect", "--tools", "claude-code"], f.io)).toBe(0);
    expect(claudeRuns(f)).toEqual(["plugin list --json"]);
    expect(f.stdout()).toContain(`claude ${INSTALL}`);
  });

  it("is silent when `claude` isn't on PATH, or with --no-plugin", async () => {
    const f = connected({ which: () => false });
    await seed(f);
    expect(await main(["connect", "--tools", "claude-code", "--yes"], f.io)).toBe(0);
    expect(claudeRuns(f)).toEqual([]);
    expect(f.stdout()).not.toContain("plugin");
    const g = connected({ isTTY: true });
    await seed(g);
    expect(await main(["connect", "--tools", "claude-code", "--yes", "--no-plugin"], g.io)).toBe(0);
    expect(claudeRuns(g)).toEqual([]);
  });

  it("never installs from inside a Claude Code session: prints the commands instead", async () => {
    const f = connected({ isTTY: true });
    f.io.env.CLAUDECODE = "1";
    await seed(f);
    expect(await main(["connect", "--tools", "claude-code", "--yes"], f.io)).toBe(0);
    expect(claudeRuns(f)).toEqual([]);
    expect(f.stdout()).toContain("not inside Claude Code");
    expect(f.stdout()).toContain(`claude ${ADD}`);
    expect(insideClaude({ CLAUDE_CODE_ENTRYPOINT: "cli" })).toBe(true);
    expect(insideClaude({})).toBe(false);
  });

  it("does nothing when the plugin is already installed", async () => {
    const f = connected({ isTTY: true }, { "plugin list --json": { code: 0, stdout: JSON.stringify([{ id: PLUGIN_ID, scope: "user" }]), stderr: "" } });
    await seed(f);
    expect(await main(["connect", "--tools", "claude-code", "--yes"], f.io)).toBe(0);
    expect(claudeRuns(f)).toEqual(["plugin list --json"]);
  });

  it("without a terminal (and no --yes), or with --json, only prints; --json reports what happened", async () => {
    const f = connected({ isTTY: false });
    await seed(f);
    expect(await main(["connect", "--tools", "claude-code"], f.io)).toBe(0);
    expect(claudeRuns(f)).toEqual(["plugin list --json"]);
    expect(f.stdout()).toContain(`claude ${INSTALL}`);
    const j = connected({ isTTY: true });
    await seed(j);
    expect(await main(["connect", "--tools", "claude-code", "--json", "--yes"], j.io)).toBe(0);
    expect(JSON.parse(j.stdout())).toMatchObject({ ok: true, alreadyConnected: true, plugin: { status: "installed" } });
  });

  it("a failed install doesn't fail connect, and says how to do it by hand (no key in the output)", async () => {
    const f = connected({}, { [INSTALL]: { code: 1, stdout: "", stderr: `Plugin not found ${KEY}\nmore` } });
    await seed(f);
    expect(await main(["connect", "--tools", "claude-code", "--yes"], f.io)).toBe(0);
    expect(f.stdout()).toContain("Jade plugin not installed");
    expect(f.stdout()).toContain(`claude ${ADD}`);
    expect(f.stdout()).not.toContain(KEY.slice(10));
  });

  it("Windows: prints the commands (Claude Code's CLI may be a .cmd)", async () => {
    const f = connected({ platform: "win32" });
    const { saveKeys } = await import("../src/credentials.js");
    saveKeys(f.io, SERVER, "Orbit", [{ tool: "codex", key: KEY, name: "Codex" }]);
    expect(await main(["connect", "--tools", "claude-code,codex", "--yes"], f.io)).toBe(0);
    expect(claudeRuns(f).filter((a) => a.startsWith("plugin"))).toEqual([]);
    expect(f.stdout()).toContain(`claude ${INSTALL}`);
  });

  it("isn't offered when Claude Code isn't one of the tools", async () => {
    const f = connected({ isTTY: true });
    const { saveKeys } = await import("../src/credentials.js");
    saveKeys(f.io, SERVER, "Orbit", [{ tool: "codex", key: KEY, name: "Codex" }]);
    expect(await main(["connect", "--tools", "codex", "--yes"], f.io)).toBe(0);
    expect(claudeRuns(f)).toEqual([]);
  });
});
