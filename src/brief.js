import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * What `jadectl brief` sends besides the task: the files changed on this branch, and hashes of the repo's CLAUDE.md /
 * AGENTS.md lines so the brief skips what the repo already says. The hash is the server's (packages/core brief.ts,
 * claudeMdLineHash): cyrb53 of the normalised line, 14 hex digits. A test pins both to the same vector.
 */

function cyrb53(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** @param {string} line */
export function normalizeLine(line) {
  return line
    .replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[.;:!]+$/, "")
    .trim();
}

/** @param {string} line */
export const lineHash = (line) => cyrb53(normalizeLine(line)).toString(16).padStart(14, "0");

/** Hashes of every text line (no headings, code fences or blanks), once each. @param {string} md */
export function markdownHashes(md) {
  const out = [];
  let fence = false;
  for (const raw of md.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(raw)) {
      fence = !fence;
      continue;
    }
    if (fence || /^\s{0,3}#/.test(raw) || !normalizeLine(raw)) continue;
    const h = lineHash(raw);
    if (!out.includes(h)) out.push(h);
  }
  return out;
}

/** The repo's CLAUDE.md and AGENTS.md line hashes (at most 5000), from the git top folder (or cwd). */
export function repoInstructionHashes(top) {
  const out = [];
  for (const name of ["CLAUDE.md", "AGENTS.md", ".claude/CLAUDE.md"]) {
    const p = join(top, name);
    try {
      // Regular files only: a symlink could point anywhere.
      const st = lstatSync(p);
      if (!st.isFile() || st.isSymbolicLink()) continue;
      for (const h of markdownHashes(readFileSync(p, "utf8").slice(0, 400_000))) if (!out.includes(h)) out.push(h);
    } catch {
      // missing or unreadable: skip
    }
  }
  return out.slice(0, 5000);
}

/**
 * Files changed on this branch: against where it left the default branch (origin/HEAD, origin/main, origin/master,
 * main, master; the first that exists), plus uncommitted and untracked files. Best effort; at most 200.
 * @param {import("./io.js").Io} io
 */
export async function changedFiles(io, cwd) {
  const git = async (...args) => {
    const r = await io.run("git", args, { cwd }).catch(() => ({ code: 1, stdout: "" }));
    return r.code === 0 ? r.stdout : null;
  };
  let base = null;
  for (const ref of ["origin/HEAD", "origin/main", "origin/master", "main", "master"]) {
    const mb = await git("merge-base", "HEAD", ref);
    if (mb?.trim()) {
      base = mb.trim();
      break;
    }
  }
  const lists = [base ? await git("diff", "--name-only", base) : await git("diff", "--name-only", "HEAD"), await git("ls-files", "--others", "--exclude-standard")];
  const files = [];
  for (const l of lists) for (const f of (l ?? "").split("\n").map((x) => x.trim()).filter(Boolean)) if (!files.includes(f)) files.push(f);
  return files.slice(0, 200);
}
