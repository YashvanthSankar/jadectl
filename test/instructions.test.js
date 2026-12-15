import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { expect } from "./expect.js";
import { main } from "../src/cli.js";
import { credentialsPath } from "../src/credentials.js";
import { END, START, instructionBlock, upsertBlock } from "../src/instructions.js";
import { fakeIo } from "./helpers.js";

const KEY = `jade_live_aaaaaaaaaaaaaaaa_${"A".repeat(43)}`;
const SERVER = "https://jade.example.com";
/** @param {string} s @param {string} sub */
const count = (s, sub) => s.split(sub).length - 1;

/** A device sign-in that hands out one key per tool asked for. */
/** @param {string[]} tools @returns {[string, () => { status?: number, body?: unknown }][]} */
const deviceRoutes = (tools) =>
  [
    ["POST /api/v1/connect/start", () => ({ body: { device_code: "d".repeat(43), user_code: "BCDF-GHJK", verification_url: `${SERVER}/connect?code=BCDF-GHJK`, expires_in: 600, interval: 3 } })],
    ["POST /api/v1/connect/poll", () => ({ body: { keys: tools.map((tool) => ({ tool, key: KEY, name: tool })), skipped: [], workspace: "Orbit" } })],
    ["GET /api/v1/agents/me/tasks", () => ({ body: { tasks: [] } })],
  ];

describe("the Jade block between markers", () => {
  const block = instructionBlock("codex");

  it("tells the agent to call get_brief with the repo's name, follow approved rules, and carry on on not_found", () => {
    expect(block.startsWith(START)).toBe(true);
    expect(block.endsWith(END)).toBe(true);
    expect(block).toContain("`get_brief`");
    expect(block).toContain("`jade` MCP server");
    expect(block).toContain("`repo` set to this repo's name");
    expect(block).toContain("folder name");
    expect(block).toContain("not_found");
    expect(block).toContain("`client` set to `codex`");
    expect(instructionBlock()).not.toContain("client");
  });

  it("creates, appends after other content, and replaces in place: idempotent, never touching the rest", () => {
    expect(upsertBlock(null, block)).toBe(`${block}\n`);
    const mine = "# My rules\n\n- Use pnpm.\n";
    const once = upsertBlock(mine, block);
    expect(once).toBe(`# My rules\n\n- Use pnpm.\n\n${block}\n`);
    expect(upsertBlock(once, block)).toBe(once);
    const old = `# Top\n\n${START}\nold jade text\n${END}\n\n# Bottom\n- keep me\n`;
    const replaced = upsertBlock(old, block);
    expect(replaced).toBe(`# Top\n\n${block}\n\n# Bottom\n- keep me\n`);
    expect(count(replaced, START)).toBe(1);
  });

  it("refuses broken markers instead of guessing", () => {
    expect(() => upsertBlock(`a\n${START}\nno end\n`, block)).toThrow("broken");
    expect(() => upsertBlock(`${END}\n${START}\n`, block)).toThrow("broken");
    expect(() => upsertBlock(`${START}\n${END}\n${START}\n${END}\n`, block)).toThrow("broken");
  });
});

describe("connect writes Codex's global instructions", () => {
  it("adds the block to ~/.codex/AGENTS.md, keeps what was there, and doesn't add a second on reconnect", async () => {
    const f = fakeIo(deviceRoutes(["codex"]));
    mkdirSync(join(f.home, ".codex"), { recursive: true });
    writeFileSync(join(f.home, ".codex", "AGENTS.md"), "# Mine\n- Be brief.\n", { mode: 0o644 });
    expect(await main(["connect", "--server", SERVER, "--tools", "codex", "--no-browser"], f.io), f.stderr()).toBe(0);
    const p = join(f.home, ".codex", "AGENTS.md");
    const text = readFileSync(p, "utf8");
    expect(text.startsWith("# Mine\n- Be brief.\n\n")).toBe(true);
    expect(text).toContain(instructionBlock("codex"));
    if (process.platform !== "win32") expect(statSync(p).mode & 0o777).toBe(0o644);
    expect(text).not.toContain(KEY.slice(10));
    // The home folder is shown as ~ only with / paths; Windows shows the whole path.
    expect(f.stdout()).toContain(`added Jade's start-of-session lines to ${process.platform === "win32" ? p : "~/.codex/AGENTS.md"}`);
    // Again (already connected): no second block, nothing said.
    expect(await main(["connect", "--server", SERVER, "--tools", "codex"], f.io)).toBe(0);
    expect(readFileSync(p, "utf8")).toBe(text);
  });

  it("creates the file when missing, follows CODEX_HOME, and prefers AGENTS.override.md when Codex has one", async () => {
    const f = fakeIo(deviceRoutes(["codex"]));
    const ch = join(f.home, "alt-codex");
    f.io.env.CODEX_HOME = ch;
    expect(await main(["connect", "--server", SERVER, "--tools", "codex", "--no-browser"], f.io), f.stderr()).toBe(0);
    expect(readFileSync(join(ch, "AGENTS.md"), "utf8")).toBe(`${instructionBlock("codex")}\n`);
    expect(readFileSync(join(ch, "config.toml"), "utf8")).toContain("[mcp_servers.jade]");
    expect(existsSync(join(f.home, ".codex"))).toBe(false);

    const g = fakeIo(deviceRoutes(["codex"]));
    mkdirSync(join(g.home, ".codex"), { recursive: true });
    writeFileSync(join(g.home, ".codex", "AGENTS.override.md"), "override\n");
    expect(await main(["connect", "--server", SERVER, "--tools", "codex", "--no-browser"], g.io)).toBe(0);
    expect(readFileSync(join(g.home, ".codex", "AGENTS.override.md"), "utf8")).toContain(START);
    expect(existsSync(join(g.home, ".codex", "AGENTS.md"))).toBe(false);
  });

  it("an already-connected machine (connected before 0.1.5) gets the block on the next connect, with no browser", async () => {
    const f = fakeIo(deviceRoutes([]));
    mkdirSync(join(f.home, ".config", "jadectl"), { recursive: true });
    writeFileSync(credentialsPath(f.io), JSON.stringify({ version: 1, default: SERVER, servers: { [SERVER]: { keys: { codex: { key: KEY } } } } }));
    expect(await main(["connect", "--server", SERVER, "--tools", "codex"], f.io)).toBe(0);
    expect(f.calls.some((c) => c.path === "/api/v1/connect/start")).toBe(false);
    expect(readFileSync(join(f.home, ".codex", "AGENTS.md"), "utf8")).toContain(instructionBlock("codex"));
  });

  it("broken markers: the file is left alone and the MCP setup still succeeds", async () => {
    const f = fakeIo(deviceRoutes(["codex"]));
    mkdirSync(join(f.home, ".codex"), { recursive: true });
    const broken = `${START}\nhalf a block\n`;
    writeFileSync(join(f.home, ".codex", "AGENTS.md"), broken);
    expect(await main(["connect", "--server", SERVER, "--tools", "codex", "--no-browser"], f.io)).toBe(0);
    expect(readFileSync(join(f.home, ".codex", "AGENTS.md"), "utf8")).toBe(broken);
    expect(f.stdout()).toContain("left alone");
  });
});

describe("import offers Cursor's per-repo rule (with consent)", () => {
  /** @param {Parameters<typeof fakeIo>[1]} [over] */
  const repoWorld = (over = {}) => {
    const f = fakeIo(
      [
        ["GET /api/v1/projects", () => ({ body: { projects: [{ id: "p", key: "ORB", name: "Orbit" }] } })],
        ["POST /api/v1/projects/ORB/import", () => ({ status: 201, body: { memory: { created: [], updated: [] }, skipped: [] } })],
      ],
      over,
    );
    f.io.env.JADE_KEY = KEY;
    f.io.env.JADE_SERVER = SERVER;
    const root = join(f.home, "orbit");
    mkdirSync(join(f.home, ".cursor"), { recursive: true }); // Cursor is installed
    mkdirSync(root, { recursive: true });
    f.io.run = async (_cmd, args) => (args.join(" ") === "rev-parse --show-toplevel" ? { code: 0, stdout: `${root}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" });
    return { ...f, root };
  };

  it("asks in a terminal; No writes nothing", async () => {
    /** @type {string[]} */
    const asked = [];
    const f = repoWorld({ isTTY: true, ask: async (q) => (asked.push(q), "n") });
    expect(await main(["import"], f.io), f.stderr()).toBe(0);
    expect(asked.some((q) => q.includes("[y/N]"))).toBe(true);
    expect(existsSync(join(f.root, ".cursor"))).toBe(false);
    expect(f.stdout()).toContain("Not written");
  });

  it("yes writes .cursor/rules/jade.mdc (alwaysApply) and adds to an existing AGENTS.md, keeping its content; idempotent", async () => {
    const f = repoWorld({ isTTY: true, ask: async () => "y" });
    writeFileSync(join(f.root, "AGENTS.md"), "# Agents\n- Run tests.\n");
    expect(await main(["import"], f.io), f.stderr()).toBe(0);
    const mdc = readFileSync(join(f.root, ".cursor", "rules", "jade.mdc"), "utf8");
    expect(mdc).toMatch(/^---\n[^]*alwaysApply: true\n---\n/);
    expect(mdc).toContain(instructionBlock("cursor"));
    const agents = readFileSync(join(f.root, "AGENTS.md"), "utf8");
    expect(agents.startsWith("# Agents\n- Run tests.\n\n")).toBe(true);
    expect(agents).toContain(instructionBlock());
    expect(f.stdout()).toContain("✓ .cursor/rules/jade.mdc");
    expect(f.stdout()).toContain("✓ AGENTS.md");
    expect(await main(["import"], f.io)).toBe(0);
    expect(readFileSync(join(f.root, ".cursor", "rules", "jade.mdc"), "utf8")).toBe(mdc);
    expect(readFileSync(join(f.root, "AGENTS.md"), "utf8")).toBe(agents);
  });

  it("never creates AGENTS.md; --yes skips the prompt; no terminal without --yes only prints the command", async () => {
    const f = repoWorld({ isTTY: false, ask: async () => { throw new Error("must not ask"); } });
    expect(await main(["import"], f.io)).toBe(0);
    expect(existsSync(join(f.root, ".cursor"))).toBe(false);
    expect(f.stdout()).toContain("npx jadectl import --yes");
    expect(await main(["import", "--yes"], f.io)).toBe(0);
    expect(existsSync(join(f.root, ".cursor", "rules", "jade.mdc"))).toBe(true);
    expect(existsSync(join(f.root, "AGENTS.md"))).toBe(false);
  });

  it("no offer when Cursor isn't installed", async () => {
    const f = repoWorld({ isTTY: true, ask: async () => { throw new Error("must not ask"); } });
    const { rmSync } = await import("node:fs");
    rmSync(join(f.home, ".cursor"), { recursive: true });
    expect(await main(["import"], f.io)).toBe(0);
    expect(existsSync(join(f.root, ".cursor"))).toBe(false);
  });
});
