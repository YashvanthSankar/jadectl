import { existsSync, lstatSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ApiError, call, explain } from "./api.js";
import { UsageError, str } from "./args.js";
import { repoInstructionHashes } from "./brief.js";
import { cleanText } from "./safety.js";
import { secretKind } from "./secrets.js";
import { ensureBlock, repoInstructionTargets } from "./instructions.js";
import { importIssues } from "./issues.js";
import { insideAgent } from "./plugin.js";
import { detectTools } from "./tools.js";

/**
 * `jadectl import`: the cold start. Gathers facts about this repo locally — the README's start, CLAUDE.md / AGENTS.md
 * line hashes (never the lines), the last 50 commit subjects, TODO/FIXME lines in tracked files, package.json scripts,
 * top-level folders — and posts them to the project (POST /projects/:key/import), so the first brief knows the
 * project. Reads only those files and git; never .env, keys or credentials (secret-looking paths are skipped, and
 * git grep only sees tracked files, so .gitignore is respected). --dry-run prints what would be sent and sends nothing.
 */

/** Paths never read or sent (the server drops them too: packages/core import.ts SECRET_PATH). */
export const SECRET_PATH = /(^|\/)(\.env(\.[^/]*)?|\.npmrc|\.netrc|\.pgpass|id_[a-z0-9]+|[^/]*\.(pem|key|p12|pfx|keystore|jks)|credentials?(\.[^/]*)?|secrets?(\.[^/]*)?|\.aws\/[^/]*|\.ssh\/[^/]*)$/i;

/** A regular file's text (never a symlink: it could point anywhere, e.g. at ~/.ssh), or null. */
export const readPlain = (p, max) => {
  try {
    const st = lstatSync(p);
    if (!st.isFile() || st.isSymbolicLink()) return null;
    return readFileSync(p, "utf8").slice(0, max);
  } catch {
    return null;
  }
};
const read = readPlain;

/**
 * The repo's facts, from git and a few known files at its top. Best effort: whatever fails is left out.
 * @param {import("./io.js").Io} io
 */
export async function gatherRepo(io, root) {
  const git = async (...args) => {
    const r = await io.run("git", args, { cwd: root }).catch(() => ({ code: 1, stdout: "" }));
    return r.code === 0 ? r.stdout : "";
  };
  const remote = (await git("remote", "get-url", "origin")).trim();
  const repo = (remote ? basename(remote.replace(/\.git$/, "").replace(/[:/]+$/, "")).replace(/^.*:/, "") : basename(root)).slice(0, 100);
  let readme = null;
  for (const name of ["README.md", "readme.md", "Readme.md", "README.markdown", "README.rst", "README.txt", "README"]) {
    readme = read(join(root, name), 20_000);
    if (readme) break;
  }
  const commits = (await git("log", "-n", "50", "--format=%cI%x09%s"))
    .split("\n")
    .map((l) => l.split("\t"))
    .filter((p) => p.length >= 2 && p[1].trim())
    .map(([date, ...s]) => ({ date: date.slice(0, 40), subject: s.join("\t").slice(0, 500) }));
  const todos = [];
  // -w, not \b: macOS git's ERE has no \b, so "\b(TODO|FIXME)\b" matched nothing there, silently (DX F4).
  for (const l of (await git("grep", "-n", "-I", "-w", "-E", "TODO|FIXME")).split("\n")) {
    const m = /^(.+?):(\d+):(.*)$/.exec(l);
    // Never a secret file's line, and never a line that looks like a key or token (checked here, before sending).
    if (!m || SECRET_PATH.test(m[1]) || secretKind(m[3])) continue;
    todos.push({ path: m[1].slice(0, 300), line: Number(m[2]), text: m[3].trim().slice(0, 1000) });
    if (todos.length >= 200) break;
  }
  let scripts;
  try {
    const pkg = JSON.parse(read(join(root, "package.json"), 200_000) ?? "null");
    if (pkg && typeof pkg.scripts === "object" && pkg.scripts) {
      scripts = Object.fromEntries(
        Object.entries(pkg.scripts)
          .filter(([, v]) => typeof v === "string")
          .slice(0, 50)
          .map(([k, v]) => [k.slice(0, 100), v.slice(0, 1000)]),
      );
    }
  } catch {
    scripts = undefined;
  }
  const folders = (await git("ls-tree", "-d", "--name-only", "HEAD"))
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 200);
  return {
    repo,
    ...(readme ? { readme } : {}),
    claudeMd: repoInstructionHashes(root),
    commits,
    todos,
    ...(scripts && Object.keys(scripts).length ? { scripts } : {}),
    folders,
  };
}

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * @param {Record<string, string | boolean>} flags
 * @param {import("./io.js").Io} io
 * @param {{ key: string, server: string }} auth
 */
export async function importRepo(flags, io, auth) {
  // `--issues`: GitHub issues → tasks (issues.js). The repo import below is unchanged.
  if (flags.issues === true) return importIssues(flags, io, auth);
  const json = flags.json === true;
  const say = (l) => {
    if (!json) io.out(`${cleanText(l)}\n`);
  };
  const top = await io.run("git", ["rev-parse", "--show-toplevel"], { cwd: io.cwd }).catch(() => ({ code: 1, stdout: "" }));
  if (top.code !== 0 || !top.stdout.trim()) throw new UsageError("Run `jadectl import` inside a git repository.");
  const root = top.stdout.trim();
  const facts = await gatherRepo(io, root);
  if (flags["dry-run"] === true) {
    if (json) io.out(`${JSON.stringify({ ok: true, dryRun: true, facts })}\n`);
    else {
      say(`Would send from ${root} (nothing was sent):`);
      say(`  README: ${facts.readme ? `${facts.readme.length} characters` : "none"}; CLAUDE.md/AGENTS.md lines: ${facts.claudeMd.length} (hashes only)`);
      say(`  Commits: ${facts.commits.length}; TODO/FIXME lines: ${facts.todos.length}; scripts: ${Object.keys(facts.scripts ?? {}).length}; folders: ${facts.folders.length}`);
      for (const t of facts.todos.slice(0, 10)) say(`    ${t.path}:${t.line}`);
    }
    return 0;
  }
  const api = (method, path, opts = {}) => call(io, auth.server, method, path, { key: auth.key, ...opts });
  let key = str(flags, "project")?.toUpperCase();
  if (!key) {
    const projects = (await api("GET", "/projects")).projects ?? [];
    const want = new Set([facts.repo, basename(root)].map(norm).filter((n) => n.length >= 2));
    const hits = projects.filter((p) => want.has(norm(p.key)) || want.has(norm(p.name)));
    if (hits.length !== 1) throw new UsageError(`Which project is this repo? Pass --project KEY (${projects.map((p) => p.key).join(", ") || "this key sees none"}).`);
    key = hits[0].key;
  }
  try {
    const r = await api("POST", `/projects/${encodeURIComponent(key)}/import`, { body: facts });
    if (json) io.out(`${JSON.stringify({ ok: true, ...r })}\n`);
    else {
      const m = r.memory ?? {};
      say(`Imported ${facts.repo} into ${key}: overview and architecture notes, ${m.created?.length ?? 0} new and ${m.updated?.length ?? 0} updated facts (waiting for a person's review; briefs use them now).`);
      for (const s of r.skipped ?? []) say(`  skipped ${s.what}: ${s.reason}`);
    }
    await offerRepoInstructions(flags, io, root, say);
    return 0;
  } catch (e) {
    if (e instanceof ApiError) {
      if (json) io.out(`${JSON.stringify({ ok: false, error: e.code, status: e.status, message: explain(e, auth.server) })}\n`);
      else io.err(`${cleanText(explain(e, auth.server))}\n`);
      return 1;
    }
    throw e;
  }
}

/**
 * Cursor has no global rules file, so after an import (where Cursor is installed) jadectl offers to write the
 * start-of-session lines into this repo: .cursor/rules/jade.mdc (alwaysApply), and the same block in AGENTS.md only if
 * the repo already has one. Writes only with consent: "y" at a [y/N] prompt in a terminal, or `--yes`. Without a
 * terminal, with --json or inside an agent tool (and no --yes) it only says how. Prints what was written.
 */
export async function offerRepoInstructions(flags, io, root, say) {
  if (flags["repo-rules"] === false) return;
  if (flags["repo-rules"] !== true && !detectTools(io, existsSync).includes("cursor")) return;
  const targets = repoInstructionTargets(root);
  const list = targets.map((t) => t.rel).join(" and ");
  let go = flags.yes === true;
  if (!go) {
    if (!io.isTTY || flags.json === true || insideAgent(io.env)) {
      say(`  Optional: \`npx jadectl import --yes\` adds Jade's start-of-session lines to ${list}, so Cursor reads the brief first.`);
      return;
    }
    say("");
    say(`  Cursor only calls Jade when a rule tells it to. Add Jade's start-of-session lines to ${list} in this repo?`);
    go = /^y(es)?$/i.test((await io.ask("  Write them? [y/N] ")).trim());
    if (!go) {
      say("  Not written. Run `npx jadectl import --yes` any time to add them.");
      return;
    }
  }
  for (const t of targets) {
    try {
      const r = ensureBlock(t.path, t.block, t.fresh);
      say(`  ${r === "unchanged" ? "–" : "✓"} ${t.rel}: ${r === "unchanged" ? "already has Jade's lines" : r === "updated" ? "updated Jade's lines" : "added Jade's lines"}`);
    } catch (e) {
      say(`  ✗ ${t.rel}: ${cleanText(e?.message ?? "not written")}`);
    }
  }
  say("  Commit them so every clone of this repo gets them.");
}
