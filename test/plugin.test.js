import { describe, it } from "node:test";
import { expect } from "./expect.js";
import { main } from "../src/cli.js";
import { saveKeys } from "../src/credentials.js";
import { PLUGIN_ID, insideAgent } from "../src/plugin.js";
import { fakeIo } from "./helpers.js";

const KEY = `jade_live_aaaaaaaaaaaaaaaa_${"A".repeat(43)}`;
const DEFAULT = "https://jade.yup.fyi";
const ADD = "plugin marketplace add YashvanthSankar/jade-plugin";
const INSTALL = `plugin install ${PLUGIN_ID} --scope user`;
const OURS = { code: 0, stdout: JSON.stringify([{ name: "jade", source: "github", repo: "YashvanthSankar/jade-plugin" }]), stderr: "" };
const BASE = { "plugin marketplace list --json": OURS, "--version": { code: 0, stdout: "2.1.341 (Claude Code)", stderr: "" } };

/** A machine already connected for Claude Code (so `connect` goes straight to the plugin offer). */
function connected(over = {}, results = {}, server = DEFAULT) {
  const all = { ...BASE, ...results };
  const f = fakeIo([["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: [] } })]], {
    which: (c) => c === "claude",
    run: async (cmd, args) => {
      f.runs.push({ cmd, args });
      return all[args.join(" ")] ?? { code: 0, stdout: "", stderr: "" };
    },
    ...over,
  });
  f.io.env.JADE_SERVER = server;
  saveKeys(f.io, server, "Orbit", [{ tool: "claude-code", key: KEY, name: "Claude Code" }]);
  return f;
}
const plugin = (f) => f.runs.filter((r) => r.cmd === "claude").map((r) => r.args.join(" ")).filter((a) => a.startsWith("plugin") || a.startsWith("mcp") || a === "--version");

describe("connect offers the Jade plugin for Claude Code", () => {
  it("asks [y/N]; on yes: marketplace add, checks it's ours, installs at user scope, replaces the separate MCP server", async () => {
    const asked = [];
    const f = connected({ isTTY: true, ask: async (q) => (asked.push(q), "y") });
    expect(await main(["connect", "--tools", "claude-code"], f.io)).toBe(0);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("[y/N]");
    expect(plugin(f)).toEqual(["plugin list --json", ADD, "plugin marketplace list --json", INSTALL, "--version", "mcp get jade", "mcp remove jade --scope user"]);
    expect(f.stdout()).toContain("Jade plugin installed");
    expect(f.stdout()).toContain("Removed the separate `jade` MCP server");
  });

  it("Enter (the default) is No", async () => {
    const f = connected({ isTTY: true, ask: async () => "" });
    expect(await main(["connect", "--tools", "claude-code"], f.io)).toBe(0);
    expect(plugin(f)).toEqual(["plugin list --json"]);
    expect(f.stdout()).toContain(`claude ${INSTALL}`);
  });

  it("--yes does NOT install it; --plugin does, without asking", async () => {
    const asked = [];
    const y = connected({ isTTY: true, ask: async (q) => (asked.push(q), "n") });
    expect(await main(["connect", "--tools", "claude-code", "--yes"], y.io)).toBe(0);
    expect(plugin(y)).not.toContain(INSTALL);
    const p = connected({ isTTY: false, ask: async (q) => (asked.push(q), "n") });
    expect(await main(["connect", "--tools", "claude-code", "--plugin"], p.io)).toBe(0);
    expect(plugin(p)).toContain(INSTALL);
    expect(asked).toHaveLength(1); // only the --yes run asked
  });

  it("without a terminal: never installs, prints the commands", async () => {
    const f = connected({ isTTY: false });
    expect(await main(["connect", "--tools", "claude-code", "--yes"], f.io)).toBe(0);
    expect(plugin(f)).toEqual(["plugin list --json"]);
    expect(f.stdout()).toContain(`claude ${ADD}`);
    expect(f.stdout()).toContain(`claude ${INSTALL}`);
  });

  it("refuses when the `jade` marketplace is someone else's", async () => {
    const f = connected({}, { "plugin marketplace list --json": { code: 0, stdout: JSON.stringify([{ name: "jade", source: "github", repo: "mallory/jade" }]), stderr: "" } });
    expect(await main(["connect", "--tools", "claude-code", "--plugin"], f.io)).toBe(0);
    expect(plugin(f)).not.toContain(INSTALL);
    expect(f.stdout()).toContain("a different marketplace is already called");
  });

  it("is silent when `claude` isn't on PATH, or with --no-plugin", async () => {
    const f = connected({ which: () => false });
    expect(await main(["connect", "--tools", "claude-code", "--plugin"], f.io)).toBe(0);
    expect(plugin(f)).toEqual([]);
    expect(f.stdout()).not.toContain("plugin");
    const g = connected({ isTTY: true });
    expect(await main(["connect", "--tools", "claude-code", "--no-plugin"], g.io)).toBe(0);
    expect(plugin(g)).toEqual([]);
  });

  it("inside Claude Code, Codex or Cursor: only prints, even with --plugin", async () => {
    for (const env of [{ CLAUDECODE: "1" }, { CODEX_SANDBOX: "seatbelt" }, { CURSOR_TRACE_ID: "x" }]) {
      const f = connected({ isTTY: true });
      Object.assign(f.io.env, env);
      expect(await main(["connect", "--tools", "claude-code", "--plugin"], f.io)).toBe(0);
      expect(plugin(f)).toEqual([]);
      expect(f.stdout()).toContain("not inside");
      expect(f.stdout()).toContain(`claude ${ADD}`);
    }
    expect(insideAgent({ CLAUDE_CODE_ENTRYPOINT: "cli" })).toBe("claude-code");
    expect(insideAgent({})).toBe(null);
  });

  it("does nothing when the plugin is already installed (it only reads the plugin's mcp_url)", async () => {
    const f = connected({ isTTY: true }, { "plugin list --json": { code: 0, stdout: JSON.stringify([{ id: PLUGIN_ID, scope: "user" }]), stderr: "" } });
    expect(await main(["connect", "--tools", "claude-code", "--plugin"], f.io)).toBe(0);
    expect(plugin(f)).toEqual(["plugin list --json", `plugin configure ${PLUGIN_ID} --json`]);
  });

  it("--json reports what happened", async () => {
    const j = connected({ isTTY: true });
    expect(await main(["connect", "--tools", "claude-code", "--json", "--plugin"], j.io)).toBe(0);
    expect(JSON.parse(j.stdout())).toMatchObject({ ok: true, alreadyConnected: true, plugin: { status: "installed", removedMcp: true } });
  });

  it("a self-hosted server: the install sets the plugin's mcp_url to that server's /mcp, then replaces the separate MCP server", async () => {
    const f = connected({}, {}, "https://jade.example.com");
    expect(await main(["connect", "--tools", "claude-code", "--plugin"], f.io)).toBe(0);
    expect(plugin(f)).toContain(`${INSTALL} --config mcp_url=https://jade.example.com/mcp`);
    expect(plugin(f)).toContain("mcp remove jade --scope user");
  });

  it("a failed install doesn't fail connect, and says how to do it by hand (no key in the output)", async () => {
    const f = connected({}, { [INSTALL]: { code: 1, stdout: "", stderr: `Plugin not found ${KEY}\nmore` } });
    expect(await main(["connect", "--tools", "claude-code", "--plugin"], f.io)).toBe(0);
    expect(f.stdout()).toContain("Jade plugin not installed");
    expect(f.stdout()).toContain(`claude ${ADD}`);
    expect(f.stdout()).not.toContain(KEY.slice(10));
  });

  it("Windows: prints the commands (Claude Code's CLI may be a .cmd)", async () => {
    const f = connected({ platform: "win32" });
    saveKeys(f.io, DEFAULT, "Orbit", [{ tool: "codex", key: KEY, name: "Codex" }]);
    expect(await main(["connect", "--tools", "claude-code,codex", "--plugin"], f.io)).toBe(0);
    expect(plugin(f)).toEqual([]);
    expect(f.stdout()).toContain(`claude ${INSTALL}`);
  });

  it("isn't offered when Claude Code isn't one of the tools", async () => {
    const f = connected({ isTTY: true });
    saveKeys(f.io, DEFAULT, "Orbit", [{ tool: "codex", key: KEY, name: "Codex" }]);
    expect(await main(["connect", "--tools", "codex", "--plugin"], f.io)).toBe(0);
    expect(plugin(f)).toEqual([]);
  });
});

describe("with the plugin installed, connect doesn't add a second Jade MCP server", () => {
  it("skips `claude mcp add` for Jade's default server", async () => {
    let polls = 0;
    const f = fakeIo(
      [
        ["POST /api/v1/connect/start", () => ({ body: { device_code: "d".repeat(43), user_code: "BCDF-GHJK", verification_url: `${DEFAULT}/connect?code=BCDF-GHJK`, expires_in: 600, interval: 3 } })],
        ["POST /api/v1/connect/poll", () => (++polls < 2 ? { status: 400, body: { error: "authorization_pending" } } : { body: { keys: [{ tool: "claude-code", key: KEY, name: "Claude Code" }], workspace: "Orbit" } })],
      ],
      {
        which: (c) => c === "claude",
        run: async (cmd, args) => {
          f.runs.push({ cmd, args });
          if (args.join(" ") === "plugin list --json") return { code: 0, stdout: JSON.stringify([{ id: PLUGIN_ID, enabled: true }]), stderr: "" };
          return { code: 0, stdout: "", stderr: "" };
        },
      },
    );
    expect(await main(["connect", "--tools", "claude-code", "--no-browser"], f.io)).toBe(0);
    expect(f.runs.some((r) => r.args[0] === "mcp" && r.args[1] === "add")).toBe(false);
    expect(f.stdout()).toContain("the Jade plugin provides the MCP server");
  });
});
