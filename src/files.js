import { chmodSync, copyFileSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";

/**
 * A folder from an environment variable (XDG_CONFIG_HOME, PI_CODING_AGENT_DIR), trimmed; undefined unless it is an
 * absolute path, so a relative value never points a config or key file at the current folder.
 * @param {string | undefined} v
 */
export const absDir = (v) => {
  const d = (v ?? "").trim();
  return d && isAbsolute(d) ? d : undefined;
};

/**
 * Writes a file atomically (a temp file in the same folder, then rename), readable by its owner only. A symlink is
 * written through: its target gets the new contents and the link stays a link (dotfile managers keep working).
 */
export function writePrivate(path, text) {
  let target = path;
  try {
    if (lstatSync(path).isSymbolicLink()) target = realpathSync(path);
  } catch {
    // Not there yet, or a dangling link: write the path itself.
  }
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, text, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, target);
}

/** Files already backed up in this run: each is backed up once, before jadectl's first change to it. */
const backedUp = new Set();

/**
 * Copies `path` to `path.bak-<timestamp>` (owner-only) once per run; never overwrites an earlier backup (a counter is
 * added). Returns the backup's path, or null when there was nothing to back up or it was backed up already.
 */
export function backup(path, now = Date.now()) {
  if (!existsSync(path)) return null;
  const real = (() => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  })();
  if (backedUp.has(real)) return null;
  const stamp = new Date(now).toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");
  for (let n = 0; n < 1000; n++) {
    const to = `${path}.bak-${stamp}${n ? `-${n}` : ""}`;
    try {
      copyFileSync(real, to, constants.COPYFILE_EXCL);
    } catch (e) {
      if (e && e.code === "EEXIST") continue;
      throw e;
    }
    chmodSync(to, 0o600);
    backedUp.add(real);
    return to;
  }
  throw new Error(`Couldn't find a free backup name for ${path}`);
}

export const readIf = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
