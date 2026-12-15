/**
 * A small JSONC reader that keeps where every value sits in the text, so a config file can be changed in place:
 * comments, key order and formatting outside the changed values stay as they were. Accepts `//` and `/* *\/`
 * comments and trailing commas (what OpenCode's opencode.jsonc allows); anything else that isn't JSON throws, and so
 * does an object with the same key twice.
 *
 * Node: { type: "object" | "array" | "string" | "number" | "literal", start, end, value?, props?, items? }
 *   props: [{ key, start, end, value: Node }] (start: the key's opening quote; end: the value's end)
 */

/** @typedef {{ type: string, start: number, end: number, value?: unknown, props?: { key: string, start: number, end: number, value: Node }[], items?: Node[] }} Node */

/** @param {string} text @returns {Node} */
export function parseJsonc(text) {
  let i = 0;
  const fail = (what) => {
    throw new Error(`${what} at character ${i}`);
  };
  const skip = () => {
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text.startsWith("//", i)) {
        while (i < text.length && text[i] !== "\n") i++;
      } else if (text.startsWith("/*", i)) {
        const e = text.indexOf("*/", i + 2);
        if (e === -1) fail("unclosed comment");
        i = e + 2;
      } else return;
    }
  };
  const string = () => {
    const start = i;
    i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === "\\") i++;
      else if (text[i] === "\n") fail("newline in a string");
      i++;
    }
    if (i >= text.length) fail("unclosed string");
    i++;
    let value;
    try {
      value = JSON.parse(text.slice(start, i));
    } catch {
      fail("bad string");
    }
    return { type: "string", start, end: i, value };
  };
  /** @returns {Node} */
  const value = () => {
    skip();
    const start = i;
    const c = text[i];
    if (c === "{") {
      i++;
      const props = [];
      const seen = new Set();
      skip();
      while (text[i] !== "}") {
        if (text[i] !== '"') fail("expected a key");
        const k = string();
        // Two of one key: JSON parsers keep the last, an edit here would change the first. Refused, like bad JSONC.
        if (seen.has(k.value)) fail(`duplicate key ${JSON.stringify(k.value)}`);
        seen.add(k.value);
        skip();
        if (text[i] !== ":") fail("expected ':'");
        i++;
        const v = value();
        props.push({ key: /** @type {string} */ (k.value), start: k.start, end: v.end, value: v });
        skip();
        if (text[i] === ",") {
          i++;
          skip();
        } else if (text[i] !== "}") fail("expected ',' or '}'");
      }
      i++;
      return { type: "object", start, end: i, props };
    }
    if (c === "[") {
      i++;
      const items = [];
      skip();
      while (text[i] !== "]") {
        items.push(value());
        skip();
        if (text[i] === ",") {
          i++;
          skip();
        } else if (text[i] !== "]") fail("expected ',' or ']'");
      }
      i++;
      return { type: "array", start, end: i, items };
    }
    if (c === '"') return string();
    const m = /^(-?\d+(\.\d+)?([eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 64));
    if (!m) fail("unexpected character");
    i += m[0].length;
    return { type: /^[tfn]/.test(m[0]) ? "literal" : "number", start, end: i, value: JSON.parse(m[0]) };
  };
  const root = value();
  skip();
  if (i !== text.length) fail("unexpected text after the end");
  return root;
}

/** The property `key` of an object node, or undefined. */
export const prop = (node, key) => (node?.type === "object" ? node.props?.find((p) => p.key === key) : undefined);

/** The leading whitespace of the line `pos` is on. */
const indentAt = (text, pos) => /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", pos - 1) + 1))[0];

/** `value` as pretty JSON whose lines after the first start with `indent`. */
const pretty = (value, indent) => JSON.stringify(value, null, 2).replace(/\n/g, `\n${indent}`);

/**
 * An edit that sets `key` on the object `obj` to `value`: the old value's text is replaced, or a new property goes in
 * first (with a comma when others follow, so a trailing comma in the file never matters).
 * @returns {{ start: number, end: number, text: string }}
 */
export function setProp(text, obj, key, value) {
  const old = prop(obj, key);
  if (old) return { start: old.value.start, end: old.value.end, text: pretty(value, indentAt(text, old.start)) };
  const outer = indentAt(text, obj.start);
  const inner = `${outer}  `;
  const entry = `\n${inner}${JSON.stringify(key)}: ${pretty(value, inner)}`;
  return { start: obj.start + 1, end: obj.start + 1, text: obj.props?.length ? `${entry},` : `${entry}\n${outer}` };
}

/** Applies non-overlapping edits. */
export function applyEdits(text, edits) {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}
