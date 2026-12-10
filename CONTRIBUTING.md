# Contributing to jadectl

Thanks for helping. jadectl is small on purpose: plain JavaScript, Node 18+, zero runtime dependencies. Please keep it
that way.

## Set up

```bash
git clone https://github.com/YashvanthSankar/jadectl && cd jadectl
npm test                 # node --test, nothing to install
node bin/jadectl.js --help
```

To try `connect` against a real Jade without touching your own tool configs, give it a throwaway home:

```bash
HOME="$(mktemp -d)" node bin/jadectl.js connect --tools codex --no-browser
```

## Ground rules

- **No runtime dependencies.** Node's standard library only. Test helpers live in `test/` (`node:test` plus a tiny
  `expect` in `test/expect.js`).
- **Never print a key.** Keys must not reach stdout, stderr, errors or logs. Run anything that came from another
  program through `redact()`, and anything that came from the server through `cleanText()` before it is printed.
- **No shells.** Run programs with `execFile`/`spawn` and an argument list, never a command string.
- **Agent commands never prompt** and never open a browser (only `ask --wait` waits). Exit codes: `0` ok, `1` error,
  `2` a person is needed.
- **Plain words** in every message: say what happened and what to do next.
- **Tests for every change.** All I/O goes through the `Io` object in `src/io.js`; `test/helpers.js` fakes it (temp
  HOME, scripted fetch, a clock that moves when the CLI sleeps), so tests never touch the network or your real configs.
- **Fictional data only** in tests, docs and examples (the `Orbit` workspace, projects `ORB` and `LUM`).
- CI runs on Linux, macOS and Windows with Node 18, 20, 22 and 24. Mind paths and file modes on Windows.

## Pull requests

1. Open an issue first for anything bigger than a small fix, so we can agree on the shape.
2. Keep the PR focused, and describe what changed and how you tested it.
3. Add a line under "Unreleased" in [CHANGELOG.md](CHANGELOG.md) for anything users will notice.

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).

## Re-recording the demo

`assets/demo.gif` is recorded with [VHS](https://github.com/charmbracelet/vhs) from `assets/demo.tape`:

```bash
vhs assets/demo.tape
```

The tape runs this checkout against the simulated server in `scripts/demo/`, in a throwaway HOME with stub `claude`
and `open` commands, so it never touches your real configs or the network.
