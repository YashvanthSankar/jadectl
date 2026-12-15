import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
import { openCommand } from "./safety.js";

/**
 * Everything jadectl touches outside itself, in one object, so tests can swap each part: the network, processes,
 * time, the terminal and the environment. Files go through node:fs directly (tests point `home` at a temp folder).
 * @typedef {{
 *   env: Record<string, string | undefined>,
 *   home: string,
 *   cwd: string,
 *   platform: string,
 *   hostname: () => string,
 *   fetch: typeof fetch,
 *   out: (s: string) => void,
 *   err: (s: string) => void,
 *   isTTY: boolean,
 *   ask: (q: string) => Promise<string>,
 *   sleep: (ms: number) => Promise<void>,
 *   now: () => number,
 *   which: (cmd: string) => boolean,
 *   run: (cmd: string, args: string[], opts?: { cwd?: string, input?: string }) => Promise<{ code: number, stdout: string, stderr: string }>,
 *   openUrl: (url: string) => Promise<boolean>,
 *   spawnInteractive?: (cmd: string, args: string[], opts: { env: Record<string, string | undefined> }) => Promise<number>,
 * }} Io
 */

/** @returns {Io} */
export function nodeIo() {
  const env = process.env;
  /** @type {Io["run"]} */
  const run = (cmd, args, opts = {}) =>
    new Promise((resolve) => {
      const child = execFile(cmd, args, { cwd: opts.cwd, timeout: 60_000, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
        resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      });
      // `input` goes to the command's stdin (never its arguments); otherwise stdin is closed at once.
      child.stdin?.on("error", () => {});
      child.stdin?.end(opts.input ?? "");
    });
  return {
    env,
    home: homedir(),
    cwd: process.cwd(),
    platform: process.platform,
    hostname: () => hostname(),
    fetch: globalThis.fetch.bind(globalThis),
    out: (s) => process.stdout.write(s),
    err: (s) => process.stderr.write(s),
    isTTY: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    ask: (q) =>
      new Promise((resolve) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        rl.question(q, (a) => {
          rl.close();
          resolve(a);
        });
      }),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
    which: (cmd) => {
      const exts = process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""];
      return (env.PATH ?? "").split(delimiter).some((dir) => dir && exts.some((e) => existsSync(join(dir, cmd + e))));
    },
    run,
    openUrl: async (url) => {
      // Best effort, never through a shell (safety.js: openCommand). Callers pass only URLs safeOpenUrl accepted.
      const [cmd, args] = openCommand(process.platform, url);
      try {
        const child = spawn(cmd, args, { stdio: "ignore", detached: true, shell: false, windowsHide: true });
        child.on("error", () => {});
        child.unref();
        return true;
      } catch {
        return false;
      }
    },
    // `jadectl handoff --run`: the other tool takes over this terminal. Never through a shell; the exit code is its.
    spawnInteractive: (cmd, args, opts) =>
      new Promise((resolve) => {
        const child = spawn(cmd, args, { stdio: "inherit", shell: false, env: opts.env });
        child.on("error", () => resolve(1));
        child.on("exit", (code, signal) => resolve(typeof code === "number" ? code : signal ? 1 : 0));
      }),
  };
}
