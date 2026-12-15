/**
 * Parses argv into positionals and flags. `--name value`, `--name=value`, and boolean flags (listed in `booleans`) with
 * no value; `--no-x` sets x to false. `--` ends the flags.
 * @param {string[]} argv
 * @param {{ booleans?: string[] }} [spec]
 * @returns {{ positionals: string[], flags: Record<string, string | boolean> }}
 */
export function parseArgs(argv, spec = {}) {
  const booleans = new Set(["help", "version", "json", "yes", "browser", "open", "wait", "advance", "dry-run", "plugin", "import", "run", "issues", ...(spec.booleans ?? [])]);
  /** @type {string[]} */
  const positionals = [];
  /** @type {Record<string, string | boolean>} */
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (a === "-h") flags.help = true;
    else if (a === "-v") flags.version = true;
    else if (a === "-y") flags.yes = true;
    else if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq >= 0 ? a.slice(2, eq) : a.slice(2);
      if (eq >= 0) flags[name] = a.slice(eq + 1);
      else if (name.startsWith("no-") && booleans.has(name.slice(3))) flags[name.slice(3)] = false;
      else if (booleans.has(name)) flags[name] = true;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) flags[name] = argv[++i];
      else throw new UsageError(`--${name} needs a value`);
    } else positionals.push(a);
  }
  return { positionals, flags };
}

export class UsageError extends Error {}

/** A string flag, or undefined. A boolean where text was expected is a usage error. */
export function str(flags, name) {
  const v = flags[name];
  if (v === undefined) return undefined;
  if (typeof v !== "string") throw new UsageError(`--${name} needs a value`);
  return v;
}
