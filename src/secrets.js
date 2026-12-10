/**
 * The server's secret guard (packages/core/src/memory.ts, secretKind), copied so `jadectl import` drops secret-looking
 * TODO lines before anything leaves the machine. A test checks both agree on the same samples.
 */

/** process.env.JADE_KEY, config.auth.token: a reference to a secret, not one. */
const DOTTED_NAME = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/;
const PLACEHOLDER = /^(?:\$|<|\{|%|\[)/;
const notAReference = (v) => !v.includes("/") && !DOTTED_NAME.test(v) && !PLACEHOLDER.test(v);
/**
 * Words joined by "-", "_" or ".": build-v2-node20-linux, release-2026-12, node20.linux. Each part is a word with an
 * optional number after it (v2, node20) or a number: readable names, not random. A part like 3c9a7d10 (letters and
 * digits mixed) is not a word, so a uuid or a hex token never passes as one.
 */
const WORDS_JOINED = /^(?:[A-Za-z]+[0-9]*|[0-9]+)(?:[-_.](?:[A-Za-z]+[0-9]*|[0-9]+))+$/;
const randomLooking = (min) => (v) => v.length >= min && /\d/.test(v) && /[A-Za-z]/.test(v) && notAReference(v) && !WORDS_JOINED.test(v);

const SECRET_PATTERNS = [
  { name: "Jade agent key", re: /\b(?:jade|stw)_live_[a-z2-7]{16}_[A-Za-z0-9_-]{20,}/ },
  { name: "private key", re: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/ },
  { name: "Anthropic key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { name: "OpenAI key", re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/ },
  { name: "OpenRouter key", re: /\bsk-or-v1-[a-f0-9]{32,}/ },
  { name: "GitHub token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/ },
  { name: "GitLab token", re: /\bglpat-[A-Za-z0-9_-]{20,}/ },
  { name: "AWS key", re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/ },
  { name: "Google API key", re: /\bAIza[A-Za-z0-9_-]{35}\b/ },
  { name: "Slack token", re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/ },
  { name: "Slack webhook", re: /hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/ },
  { name: "Stripe key", re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/ },
  { name: "webhook secret", re: /\bwhsec_[A-Za-z0-9_-]{16,}/ },
  { name: "npm token", re: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { name: "JSON web token", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: "bearer token", re: /\bBearer\s+([A-Za-z0-9._~+/-]{24,}=*)/, value: (v) => !DOTTED_NAME.test(v) },
  { name: "password in a URL", re: /[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s/@]{3,}@/i },
  {
    name: "secret assignment",
    re: /\b(?:api[ _-]?key|secret|token|password|passwd|pwd|access[_-]?key|client[_-]?secret|auth)\b["']?\s*[:=]\s*["']?([^\s"',;`]+)/i,
    value: randomLooking(16),
  },
  // A .env line: DB_PASSWORD=…, JWT_SECRET=…, GITHUB_TOKEN=…, JADE_MASTER_KEY=…
  {
    name: "secret in an env line",
    re: /\b[A-Z0-9_]*(?:PASSWORD|PASSWD|PWD|SECRET|TOKEN|KEY)\s*=\s*["']?([^\s"',;`]+)/,
    value: randomLooking(12),
  },
  // 64 or more hex digits on their own: a raw key (a sha256:… image digest is public and allowed).
  { name: "hex key", re: /(?<![\w:])[A-Fa-f0-9]{64,}(?!\w)/ },
];

/** The kind of secret `text` seems to hold, or null. */
/** @param {string} text @returns {string | null} */
export function secretKind(text) {
  for (const p of SECRET_PATTERNS) {
    if (!p.value) {
      if (p.re.test(text)) return p.name;
      continue;
    }
    const re = new RegExp(p.re.source, p.re.flags.includes("g") ? p.re.flags : `${p.re.flags}g`);
    for (const m of text.matchAll(re)) if (p.value(m[1] ?? "")) return p.name;
  }
  return null;
}
