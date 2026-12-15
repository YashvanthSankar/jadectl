/* eslint-disable no-control-regex -- matching control characters is the point here */
/**
 * Text from a server is printed to a terminal: no control characters, no escape sequences (they could rewrite the
 * screen, hide a line or set the window title). Newlines and tabs stay. Used for everything printed outside --json.
 * @param {unknown} s
 */
export function cleanText(s) {
  return String(s ?? "")
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, "") // OSC … BEL/ST
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "") // CSI
    .replace(/\u009b[0-?]*[ -/]*[@-~]/g, "") // 8-bit CSI
    .replace(/\u001b[@-_]?/g, "") // any other ESC
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/[‪-‮⁦-⁩]/g, ""); // bidi overrides
}

/**
 * A URL we may hand to the system's browser opener: http(s), on the same origin as the server the person chose, with
 * nothing that could read as an option or break out of an argument. Returns the URL (as the URL parser writes it) or
 * null, in which case it is only printed.
 * @param {unknown} url
 * @param {string} server
 */
export function safeOpenUrl(url, server) {
  if (typeof url !== "string" || !url || url.startsWith("-") || /[\s"'`<>^|\\]/.test(url) || /[\u0000-\u001f\u007f-\u009f]/.test(url)) return null;
  let u;
  let s;
  try {
    u = new URL(url);
    s = new URL(server);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.origin !== s.origin || u.username || u.password) return null;
  const href = u.href;
  return href.startsWith("-") ? null : href;
}

/**
 * How each system opens a URL, never through a shell: macOS `open`, Windows `rundll32 url.dll,FileProtocolHandler`
 * (not `cmd /c start`, which reads & and ^), elsewhere `xdg-open`. The URL is one argument.
 * @param {string} platform
 * @param {string} url
 * @returns {[string, string[]]}
 */
export function openCommand(platform, url) {
  if (platform === "darwin") return ["open", [url]];
  if (platform === "win32") return ["rundll32", ["url.dll,FileProtocolHandler", url]];
  return ["xdg-open", [url]];
}

/** One line: every run of whitespace and line break (NEL too) becomes one space. Same as the server's oneLine. */
export const oneLine = (s) => String(s ?? "").replace(/[\s\u0085]+/g, " ").trim();
