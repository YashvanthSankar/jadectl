#!/usr/bin/env node
import { main } from "../src/cli.js";
import { nodeIo } from "../src/io.js";

main(process.argv.slice(2), nodeIo()).then(
  (code) => process.exit(code),
  (err) => {
    // Never print a stack or a request body: they could hold a key.
    process.stderr.write(`jadectl: ${err && err.message ? String(err.message).replace(/jade_live_[A-Za-z0-9_-]+/g, "jade_live_…") : "failed"}\n`);
    process.exit(1);
  },
);
