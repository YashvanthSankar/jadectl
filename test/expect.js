import { inspect } from "node:util";

/**
 * The few `expect` matchers the tests use, on top of `node:test`, so the repo needs no test framework and runs on every
 * Node version jadectl supports. Semantics follow Vitest/Jest: `toEqual` ignores properties set to undefined,
 * `toMatchObject` checks a subset, `toContain` works on strings and arrays.
 */

const show = (v) => inspect(v, { depth: 6, breakLength: 120 });
const isObj = (v) => v !== null && typeof v === "object";

/** Deep equality; with `subset`, `b` only needs to be contained in `a`. Properties set to undefined count as absent. */
function equals(a, b, subset = false) {
  if (Object.is(a, b)) return true;
  if (!isObj(a) || !isObj(b)) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => equals(x, b[i], subset));
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (a instanceof RegExp || b instanceof RegExp) return String(a) === String(b);
  const keys = (o) => Object.keys(o).filter((k) => o[k] !== undefined);
  const kb = keys(b);
  if (!subset && keys(a).length !== kb.length) return false;
  return kb.every((k) => Object.prototype.hasOwnProperty.call(a, k) && equals(a[k], b[k], subset));
}

class AssertionError extends Error {
  constructor(message, label) {
    super(label ? `${label}: ${message}` : message);
    this.name = "AssertionError";
  }
}

/**
 * @param {unknown} actual
 * @param {string} [label]
 */
export function expect(actual, label) {
  const make = (negate) => {
    const check = (pass, message) => {
      if (pass === negate) throw new AssertionError(negate ? `not: ${message}` : message, label);
    };
    return {
      toBe: (want) => check(Object.is(actual, want), `expected ${show(actual)} to be ${show(want)}`),
      toEqual: (want) => check(equals(actual, want), `expected ${show(actual)} to equal ${show(want)}`),
      toMatchObject: (want) => check(equals(actual, want, true), `expected ${show(actual)} to match ${show(want)}`),
      toBeUndefined: () => check(actual === undefined, `expected ${show(actual)} to be undefined`),
      toMatch: (re) => check(typeof actual === "string" && re.test(actual), `expected ${show(actual)} to match ${re}`),
      toBeNull: () => check(actual === null, `expected ${show(actual)} to be null`),
      toBeTruthy: () => check(Boolean(actual), `expected ${show(actual)} to be truthy`),
      toBeLessThan: (n) => check(/** @type {number} */ (actual) < n, `expected ${show(actual)} to be less than ${n}`),
      toBeGreaterThan: (n) => check(/** @type {number} */ (actual) > n, `expected ${show(actual)} to be greater than ${n}`),
      toHaveLength: (n) => check(isObj(actual) || typeof actual === "string" ? /** @type {any} */ (actual).length === n : false, `expected ${show(actual)} to have length ${n}`),
      toContain: (item) => {
        const pass = typeof actual === "string" ? actual.includes(String(item)) : Array.isArray(actual) ? actual.includes(item) : false;
        check(pass, `expected ${show(actual)} to contain ${show(item)}`);
      },
      toThrow: (want) => {
        let thrown = null;
        try {
          /** @type {() => unknown} */ (actual)();
        } catch (e) {
          thrown = e;
        }
        const msg = thrown ? String(thrown?.message ?? thrown) : "";
        const pass = Boolean(thrown) && (want === undefined || (want instanceof RegExp ? want.test(msg) : msg.includes(String(want))));
        check(pass, thrown ? `expected the error ${show(msg)} to match ${show(want)}` : "expected the function to throw");
      },
    };
  };
  return { ...make(false), not: make(true) };
}
