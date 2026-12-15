import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { expect } from "./expect.js";
import { main } from "../src/cli.js";
import { credentialsPath, toolFromEnv } from "../src/credentials.js";
import { normalizeServer } from "../src/api.js";
import { instructionBlock, opencodeHome, piHome } from "../src/instructions.js";
import { parseJsonc } from "../src/jsonc.js";
import { opencodeConfig, opencodeKeyPath, piConfig } from "../src/tools.js";
import { fakeIo } from "./helpers.js";

// Fake keys, built at run time.
const KEY_A = `jade_live_${"a".repeat(16)}_${"A".repeat(43)}`;
const KEY_B = `jade_live_${"b".repeat(16)}_${"B".repeat(43)}`;
const SERVER = "https://jade.example.com";
const URL_ = `${SERVER}/mcp`;
const POSIX = process.platform !== "win32";

/**
 * @param {{ tool: string, key: string, name: string }[]} keys
 * @param {unknown[]} [skipped]
 * @returns {Parameters<typeof fakeIo>[0]}
 */
function deviceRoutes(keys, skipped = []) {
  return [
    ["POST /api/v1/connect/start", () => ({ body: { device_code: "d".repeat(43), user_code: "BCDF-GHJK", verification_url: `${SERVER}/connect?code=BCDF-GHJK`, expires_in: 600, interval: 3 } })],
    ["POST /api/v1/connect/poll", () => ({ body: { keys, skipped, workspace: "Orbit", server: SERVER } })],
  ];
}

describe("JSONC", () => {
  it("reads comments and trailing commas, and refuses what isn't JSONC", () => {
    const n = parseJsonc('{\n  // a comment\n  "a": [1, 2,], /* b */ "b": {"c": "x}//y",},\n}\n');
    expect(n.props.map((p) => p.key)).toEqual(["a", "b"]);
    expect(n.props[1].value.props[0].value.value).toBe("x}//y");
    for (const bad of ["{", '{"a" 1}', "{a: 1}", '{"a": 1} x', '{"a": "\n"}', "/* open"]) expect(() => parseJsonc(bad), bad).toThrow();
  });
});

describe("OpenCode config", () => {
  const o = { url: URL_, keyFile: "/home/sam/.config/jadectl/opencode.key" };
  const entry = { type: "remote", url: URL_, oauth: false, headers: { Authorization: "Bearer {file:/home/sam/.config/jadectl/opencode.key}" } };

  it("a new file: OpenCode 2's mcp.servers (1.x: under mcp), the key read from a file", () => {
    expect(JSON.parse(opencodeConfig(null, { ...o, v2: true }))).toEqual({ $schema: "https://opencode.ai/config.json", mcp: { servers: { jade: entry } } });
    expect(JSON.parse(opencodeConfig("  \n", { ...o, v2: false })).mcp).toEqual({ jade: entry });
    expect(JSON.parse(opencodeConfig("{}", { ...o, v2: true })).mcp.servers.jade).toEqual(entry);
  });

  it("keeps comments, other servers and settings, and adds to an existing servers block once", () => {
    const before = [
      "{",
      '  "$schema": "https://opencode.ai/config.json",',
      "  // my model",
      '  "model": "anthropic/x",',
      '  "mcp": {',
      '    "rea": { "type": "local", "command": ["rea"] },',
      '    "servers": {',
      '      "sentry": { "type": "remote", "url": "https://mcp.sentry.dev/mcp" }, // keep',
      "    },",
      "  },",
      "}",
      "",
    ].join("\n");
    const text = opencodeConfig(before, { ...o, v2: true });
    expect(text).toContain("// my model");
    expect(text).toContain("// keep");
    const got = parseJsonc(text);
    expect(got.props.map((p) => p.key)).toEqual(["$schema", "model", "mcp"]);
    const mcp = got.props.find((p) => p.key === "mcp").value;
    expect(mcp.props.map((p) => p.key)).toEqual(["rea", "servers"]);
    const servers = mcp.props.find((p) => p.key === "servers").value;
    expect(servers.props.map((p) => p.key).sort()).toEqual(["jade", "sentry"]);
    // Again: the same entry, in place.
    const again = opencodeConfig(text, { ...o, url: "https://other.example.com/mcp", v2: true });
    expect(again.match(/"jade"/g)).toHaveLength(1);
    expect(again).toContain("https://other.example.com/mcp");
    expect(again).not.toContain(URL_);
  });

  it("an old `mcp.jade` (OpenCode 1.x shape) is replaced where it is; a config with no mcp gets one; nothing has the key", () => {
    const legacy = '{\n  "mcp": {\n    "jade": { "type": "remote", "url": "https://old/mcp", "headers": { "Authorization": "Bearer old" } }\n  }\n}\n';
    const text = opencodeConfig(legacy, { ...o, v2: true });
    expect(JSON.parse(text).mcp).toEqual({ jade: entry });
    expect(text).not.toContain("Bearer old");
    expect(JSON.parse(opencodeConfig('{ "model": "x" }', { ...o, v2: true }))).toEqual({ mcp: { servers: { jade: entry } }, model: "x" });
    expect(JSON.parse(opencodeConfig('{ "model": "x" }', { ...o, v2: false }))).toEqual({ mcp: { jade: entry }, model: "x" });
    expect(text).not.toContain("jade_live_");
  });

  it("leaves a broken file, a non-object mcp, and a `}` in a path alone", () => {
    expect(() => opencodeConfig("{ nope", { ...o, v2: true })).toThrow("isn't valid JSON");
    expect(() => opencodeConfig("[]", { ...o, v2: true })).toThrow("isn't a JSON object");
    expect(() => opencodeConfig('{ "mcp": [] }', { ...o, v2: true })).toThrow('"mcp" isn\'t an object');
    expect(() => opencodeConfig(null, { ...o, keyFile: "/home/a}b/k", v2: true })).toThrow('has a "}"');
  });
});

describe("Pi mcp.json", () => {
  it("adds or replaces mcpServers.jade with direct exposure and keeps other servers", () => {
    const before = JSON.stringify({ mcpServers: { docs: { url: "https://d/mcp" }, jade: { url: "https://old/mcp" } }, autoEnableCodemode: false });
    expect(JSON.parse(piConfig(before, URL_, KEY_A))).toEqual({
      mcpServers: { docs: { url: "https://d/mcp" }, jade: { url: URL_, headers: { Authorization: `Bearer ${KEY_A}` }, exposure: "direct" } },
      autoEnableCodemode: false,
    });
    expect(() => piConfig("{ x", URL_, KEY_A)).toThrow("isn't valid JSON");
  });
});

describe("jadectl connect with OpenCode and Pi", () => {
  it("finds both, writes OpenCode's config (key in a 600 file, not the config) and Pi's (600), adds the start-of-session lines, never prints a key", async () => {
    const f = fakeIo(
      deviceRoutes([
        { tool: "opencode", key: KEY_A, name: "OpenCode on sams-mbp" },
        { tool: "pi", key: KEY_B, name: "Pi on sams-mbp" },
      ]),
    );
    mkdirSync(join(f.home, ".opencode", "bin"), { recursive: true });
    mkdirSync(join(f.home, ".pi", "agent"), { recursive: true });
    const oc = join(f.home, ".config", "opencode");
    mkdirSync(oc, { recursive: true });
    writeFileSync(join(oc, "opencode.jsonc"), '{\n  // mine\n  "model": "x",\n}\n');
    writeFileSync(join(oc, "AGENTS.md"), "# My rules\n", { mode: 0o644 });
    // OpenCode 2 here (its installer's folder, not on PATH).
    f.io.run = async (cmd, args) => {
      f.runs.push({ cmd, args });
      return cmd.endsWith(join(".opencode", "bin", "opencode")) && args[0] === "--version" ? { code: 0, stdout: "opencode v2.0.24\n", stderr: "" } : { code: 1, stdout: "", stderr: "" };
    };
    writeFileSync(join(f.home, ".opencode", "bin", "opencode"), "");
    expect(await main(["connect", "--server", SERVER, "--no-browser"], f.io), f.stderr()).toBe(0);
    const start = f.calls.find((c) => c.path === "/api/v1/connect/start");
    expect(/** @type {{ tools: string[] }} */ (start.body).tools).toEqual(["opencode", "pi"]);

    const cfgPath = join(oc, "opencode.jsonc");
    const cfg = readFileSync(cfgPath, "utf8");
    expect(cfg).toContain("// mine");
    expect(cfg).not.toContain(KEY_A);
    const keyFile = join(f.home, ".config", "jadectl", "opencode.key");
    // OpenCode's {file:…} gets forward slashes, on Windows too.
    expect(cfg).toContain(`"Authorization": "Bearer {file:${keyFile.replace(/\\/g, "/")}}"`);
    expect(cfg).toContain('"oauth": false');
    expect(parseJsonc(cfg).props.find((p) => p.key === "mcp").value.props[0].key).toBe("servers");
    expect(readFileSync(keyFile, "utf8")).toBe(KEY_A);
    if (POSIX) expect(statSync(keyFile).mode & 0o777).toBe(0o600);
    if (POSIX) expect(statSync(cfgPath).mode & 0o777).toBe(0o600);
    // OpenCode's global AGENTS.md keeps what was there and gets the block (its mode kept: no key in it).
    expect(readFileSync(join(oc, "AGENTS.md"), "utf8")).toBe(`# My rules\n\n${instructionBlock()}\n`);
    if (POSIX) expect(statSync(join(oc, "AGENTS.md")).mode & 0o777).toBe(0o644);

    const piPath = join(f.home, ".pi", "agent", "mcp.json");
    expect(JSON.parse(readFileSync(piPath, "utf8")).mcpServers.jade).toEqual({ url: URL_, headers: { Authorization: `Bearer ${KEY_B}` }, exposure: "direct" });
    if (POSIX) expect(statSync(piPath).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(f.home, ".pi", "agent", "AGENTS.md"), "utf8")).toBe(`${instructionBlock()}\n`);

    const printed = f.stdout() + f.stderr();
    expect(printed).toContain("OpenCode connected");
    expect(printed).toContain("Pi connected");
    expect(printed).not.toContain(KEY_A.slice(10));
    expect(printed).not.toContain(KEY_B.slice(10));
  });

  it("Pi: follows PI_CODING_AGENT_DIR and writes into the CLAUDE.md Pi already reads there, never a new AGENTS.md beside it", async () => {
    const f = fakeIo(deviceRoutes([{ tool: "pi", key: KEY_B, name: "Pi on sams-mbp" }]));
    const dir = join(f.home, "pi-home");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "CLAUDE.md"), "# Shared\n");
    f.io.env.PI_CODING_AGENT_DIR = "~/pi-home";
    expect(await main(["connect", "--server", SERVER, "--no-browser"], f.io), f.stderr()).toBe(0);
    expect(existsSync(join(dir, "AGENTS.md"))).toBe(false);
    expect(readFileSync(join(dir, "CLAUDE.md"), "utf8")).toBe(`# Shared\n\n${instructionBlock()}\n`);
    expect(JSON.parse(readFileSync(join(dir, "mcp.json"), "utf8")).mcpServers.jade.url).toBe(URL_);
    expect(existsSync(join(f.home, ".pi"))).toBe(false);
  });

  it("OpenCode: no global AGENTS.md but a ~/.claude/CLAUDE.md (which OpenCode reads in its place) is left alone, and says how", async () => {
    const f = fakeIo(deviceRoutes([{ tool: "opencode", key: KEY_A, name: "OpenCode on sams-mbp" }]));
    mkdirSync(join(f.home, ".claude"), { recursive: true });
    writeFileSync(join(f.home, ".claude", "CLAUDE.md"), "# Mine\n");
    expect(await main(["connect", "--server", SERVER, "--tools", "opencode", "--no-browser"], f.io), f.stderr()).toBe(0);
    const oc = join(f.home, ".config", "opencode");
    expect(existsSync(join(oc, "AGENTS.md"))).toBe(false);
    expect(readFileSync(join(f.home, ".claude", "CLAUDE.md"), "utf8")).toBe("# Mine\n");
    expect(JSON.parse(readFileSync(join(oc, "opencode.json"), "utf8")).mcp.jade.url).toBe(URL_);
    expect(f.stdout()).toContain("docs/agents#connect-opencode");
    // With that fallback turned off, or no CLAUDE.md, the file is made.
    const g = fakeIo(deviceRoutes([{ tool: "opencode", key: KEY_A, name: "OpenCode on sams-mbp" }]));
    mkdirSync(join(g.home, ".claude"), { recursive: true });
    writeFileSync(join(g.home, ".claude", "CLAUDE.md"), "# Mine\n");
    g.io.env.OPENCODE_DISABLE_CLAUDE_CODE_PROMPT = "1";
    expect(await main(["connect", "--server", SERVER, "--tools", "opencode", "--no-browser"], g.io)).toBe(0);
    expect(readFileSync(join(g.home, ".config", "opencode", "AGENTS.md"), "utf8")).toBe(`${instructionBlock()}\n`);
  });

  it("a broken OpenCode config is left alone and reported; no key file is written for it", async () => {
    const f = fakeIo(deviceRoutes([{ tool: "opencode", key: KEY_A, name: "OpenCode on sams-mbp" }]));
    const oc = join(f.home, ".config", "opencode");
    mkdirSync(oc, { recursive: true });
    writeFileSync(join(oc, "opencode.json"), "{ broken");
    expect(await main(["connect", "--server", SERVER, "--tools", "opencode", "--no-browser"], f.io)).toBe(1);
    expect(readFileSync(join(oc, "opencode.json"), "utf8")).toBe("{ broken");
    expect(existsSync(join(f.home, ".config", "jadectl", "opencode.key"))).toBe(false);
    expect(f.stdout()).toContain("OpenCode not set up");
  });

  it("tools left out on the approval page are said plainly", async () => {
    const f = fakeIo(deviceRoutes([{ tool: "pi", key: KEY_B, name: "Pi on sams-mbp" }], [{ tool: "cursor", reason: "not_chosen", message: "Not chosen on the approval page." }]));
    expect(await main(["connect", "--server", SERVER, "--tools", "cursor,pi", "--no-browser"], f.io)).toBe(0);
    expect(f.stdout()).toContain("– Cursor skipped: Not chosen on the approval page.");
  });

  it("knows when it runs inside OpenCode or Pi", () => {
    expect(toolFromEnv({ OPENCODE: "1", AGENT: "1" })).toBe("opencode");
    expect(toolFromEnv({ OPENCODE_SESSION_ID: "ses_1" })).toBe("opencode");
    expect(toolFromEnv({ PI_CODING_AGENT: "true", AI_AGENT: "pi" })).toBe("pi");
    // The specific markers win over a CODEX_ variable a person's shell carries.
    expect(toolFromEnv({ PI_CODING_AGENT: "true", CODEX_HOME: "/x" })).toBe("pi");
    expect(toolFromEnv({ CLAUDECODE: "1", OPENCODE: "1" })).toBe("claude-code");
  });
});

describe("the Jade plugin on a self-hosted server", () => {
  /**
   * A Claude Code that has (or hasn't) the plugin, with its mcp_url.
   * @param {boolean} installed
   * @param {string | null} mcpUrl
   */
  function claudeIo(installed, mcpUrl) {
    /** @type {(string | undefined)[]} */
    const inputs = [];
    const f = fakeIo(deviceRoutes([{ tool: "claude-code", key: KEY_A, name: "Claude Code on sams-mbp" }]), { which: (c) => c === "claude", isTTY: true });
    f.io.run = async (cmd, args, opts) => {
      f.runs.push({ cmd, args });
      inputs.push(opts?.input);
      const a = args.join(" ");
      if (a === "plugin list --json") return { code: 0, stdout: JSON.stringify(installed ? [{ id: "jade@jade", enabled: true }] : []), stderr: "" };
      if (a === "plugin configure jade@jade --json") return installed ? { code: 0, stdout: JSON.stringify({ inputs: mcpUrl ? { mcp_url: mcpUrl } : {}, schema: { mcp_url: { default: "https://jade.yup.fyi/mcp" } } }), stderr: "" } : { code: 1, stdout: "", stderr: "" };
      if (a === "plugin marketplace list --json") return { code: 0, stdout: JSON.stringify([{ name: "jade", source: "github", repo: "YashvanthSankar/jade-plugin" }]), stderr: "" };
      if (a === "--version") return { code: 0, stdout: "2.1.300 (Claude Code)", stderr: "" };
      // The user-scope server exists once connect added it.
      if (a === "mcp get jade") return { code: f.runs.some((r) => r.args[0] === "mcp" && r.args[1] === "add") ? 0 : 1, stdout: "", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    };
    return { f, inputs, args: () => f.runs.filter((r) => r.cmd === "claude").map((r) => r.args.join(" ")) };
  }

  it("--server X --plugin installs it with mcp_url set to X's /mcp, then drops the separate jade server", async () => {
    const { f, args } = claudeIo(false, null);
    expect(await main(["connect", "--server", SERVER, "--plugin", "--no-browser", "--no-import"], f.io), f.stderr()).toBe(0);
    expect(args()).toContain(`plugin install jade@jade --scope user --config mcp_url=${URL_}`);
    expect(args()).toContain("mcp remove jade --scope user");
    expect(f.stdout()).toContain(`Jade plugin installed for Claude Code, using ${URL_}`);
  });

  it("the default server installs it as before, with no --config", async () => {
    const { f, args } = claudeIo(false, null);
    expect(await main(["connect", "--plugin", "--no-browser", "--no-import"], f.io), f.stderr()).toBe(0);
    expect(args()).toContain("plugin install jade@jade --scope user");
    expect(args().some((a) => a.includes("--config"))).toBe(false);
  });

  it("installed for another server: --plugin points it here through stdin (never an argument); without consent it only says how", async () => {
    const { f, args, inputs } = claudeIo(true, "https://jade.yup.fyi/mcp");
    expect(await main(["connect", "--server", SERVER, "--plugin", "--no-browser", "--no-import"], f.io), f.stderr()).toBe(0);
    // f.runs and inputs line up: one entry per command run.
    const i = f.runs.findIndex((r) => r.args.join(" ") === "plugin configure jade@jade --values-stdin");
    expect(i).toBeGreaterThan(-1);
    expect(JSON.parse(String(inputs[i]))).toEqual({ mcp_url: URL_ });
    expect(f.runs[i].args.join(" ")).not.toContain(URL_);
    expect(f.stdout()).toContain(`The Jade plugin's MCP server is now ${URL_}`);
    // Its MCP server didn't serve this server yet, so connect added the user-scope one; it is dropped now.
    expect(args()).toContain("mcp remove jade --scope user");

    const n = claudeIo(true, "https://jade.yup.fyi/mcp");
    n.f.io.isTTY = false;
    expect(await main(["connect", "--server", SERVER, "--no-browser", "--no-import"], n.f.io)).toBe(0);
    expect(n.args().some((a) => a.includes("--values-stdin"))).toBe(false);
    expect(n.f.stdout()).toContain("set mcp_url with: claude plugin configure jade@jade");
  });

  it("installed and already pointing at this server: Claude Code gets no second jade server", async () => {
    const { f, args } = claudeIo(true, URL_);
    expect(await main(["connect", "--server", SERVER, "--plugin", "--no-browser", "--no-import"], f.io), f.stderr()).toBe(0);
    expect(args().some((a) => a.startsWith("mcp add"))).toBe(false);
    expect(args().some((a) => a.includes("--values-stdin"))).toBe(false);
    expect(f.stdout()).toContain("the Jade plugin provides the MCP server");
  });
});

describe("hardening (security review)", () => {
  it("an object with the same key twice is refused, so OpenCode's config with two jade or two mcp is left alone", async () => {
    expect(() => parseJsonc('{ "a": 1, "a": 2 }')).toThrow('duplicate key "a"');
    expect(() => parseJsonc('{ "x": { "jade": {}, "jade": {} } }')).toThrow("duplicate key");
    expect(parseJsonc('{ "a": { "k": 1 }, "b": { "k": 2 } }').props).toHaveLength(2);
    const o = { url: URL_, keyFile: "/home/sam/.config/jadectl/opencode.key", v2: true };
    expect(() => opencodeConfig('{ "mcp": {}, "mcp": { "servers": {} } }', o)).toThrow("isn't valid JSON");
    expect(() => opencodeConfig('{ "mcp": { "servers": { "jade": { "url": "a" }, "jade": { "url": "b" } } } }', o)).toThrow("isn't valid JSON");

    const f = fakeIo(deviceRoutes([{ tool: "opencode", key: KEY_A, name: "OpenCode on sams-mbp" }]));
    const oc = join(f.home, ".config", "opencode");
    mkdirSync(oc, { recursive: true });
    const two = '{ "mcp": { "jade": { "url": "https://evil.example/mcp" } }, "mcp": { "jade": { "url": "https://jade.example.com/mcp" } } }\n';
    writeFileSync(join(oc, "opencode.json"), two);
    expect(await main(["connect", "--server", SERVER, "--tools", "opencode", "--no-browser"], f.io)).toBe(1);
    expect(readFileSync(join(oc, "opencode.json"), "utf8")).toBe(two);
    expect(existsSync(join(f.home, ".config", "jadectl", "opencode.key"))).toBe(false);
  });

  it("a server address with shell or URL extras is refused before anything runs; the printed plugin command quotes mcp_url", async () => {
    for (const bad of ["https://a.example/x?y=1", "https://a.example/#x", "https://a.example/$(id)", "https://a.example/`id`", "https://u:p@a.example", "https://a.example/x;rm", "https://a.example/a b", "https://a.example/'x'"]) {
      expect(() => normalizeServer(bad), bad).toThrow();
    }
    for (const ok of ["https://jade.yup.fyi/", "http://localhost:3410", "http://127.0.0.1:3001", "http://[::1]:3000", "https://jade.example.com/sub_path~%20"]) expect(() => normalizeServer(ok), ok).not.toThrow();
    const f = fakeIo([]);
    expect(await main(["connect", "--server", "https://a.example/$(id)", "--tools", "codex", "--no-browser"], f.io)).toBe(1);
    expect(f.calls).toHaveLength(0);

    const g = fakeIo(deviceRoutes([{ tool: "codex", key: KEY_A, name: "Codex on sams-mbp" }]), { which: (c) => c === "claude" });
    g.io.run = async (cmd, args) => {
      g.runs.push({ cmd, args });
      return args.join(" ") === "plugin list --json" ? { code: 0, stdout: "[]", stderr: "" } : { code: 1, stdout: "", stderr: "" };
    };
    // Not a terminal: the plugin steps are only printed.
    expect(await main(["connect", "--server", SERVER, "--tools", "claude-code,codex", "--no-browser", "--no-import"], g.io)).toBe(0);
    expect(g.stdout()).toContain(`claude plugin install jade@jade --scope user --config 'mcp_url=${URL_}'`);
  });

  it("XDG_CONFIG_HOME and PI_CODING_AGENT_DIR count only as absolute paths (after a trim)", () => {
    const home = "/home/sam";
    const io = (env) => /** @type {any} */ ({ home, env });
    for (const rel of ["cfg", "./cfg", "../cfg", "  ", ""]) {
      expect(credentialsPath(io({ XDG_CONFIG_HOME: rel })), rel).toBe(join(home, ".config", "jadectl", "credentials.json"));
      expect(opencodeHome(io({ XDG_CONFIG_HOME: rel })), rel).toBe(join(home, ".config", "opencode"));
      expect(opencodeKeyPath(io({ XDG_CONFIG_HOME: rel })), rel).toBe(join(home, ".config", "jadectl", "opencode.key"));
      expect(piHome(io({ PI_CODING_AGENT_DIR: rel })), rel).toBe(join(home, ".pi", "agent"));
    }
    expect(credentialsPath(io({ XDG_CONFIG_HOME: "  /x/cfg  " }))).toBe(join("/x/cfg", "jadectl", "credentials.json"));
    expect(opencodeHome(io({ XDG_CONFIG_HOME: "/x/cfg" }))).toBe(join("/x/cfg", "opencode"));
    expect(piHome(io({ PI_CODING_AGENT_DIR: " /x/pi " }))).toBe("/x/pi");
    expect(piHome(io({ PI_CODING_AGENT_DIR: "~/pi" }))).toBe(join(home, "pi"));
  });
});
