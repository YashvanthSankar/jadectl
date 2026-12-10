# Security policy

jadectl handles agent keys for your Jade workspace, so security reports are very welcome.

## Reporting a vulnerability

Please **don't open a public issue**. Email **yashvanth@yashvanth.com** with:

- what you found and its impact,
- the steps to reproduce (a proof of concept helps),
- the jadectl version (`npx jadectl --version`), your OS and Node version.

You can also use GitHub's [private vulnerability reporting](https://github.com/YashvanthSankar/jadectl/security/advisories/new).

We aim to reply within a few days. Once a fix ships, we'll credit you in the release notes unless you'd rather
not be named.

## Supported versions

Only the latest release on npm gets security fixes. Upgrade with `npx jadectl@latest`.

## Scope

In scope: this CLI. For example, a key being printed or written somewhere readable by others, a config file being
corrupted, a command or URL being run through a shell, or server text that can manipulate the terminal.

Issues in the Jade service itself (jade.yup.fyi) can go to the same address.

## What jadectl already does

See [Security model](README.md#security-model) in the README.
