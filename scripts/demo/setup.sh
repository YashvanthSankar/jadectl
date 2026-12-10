# Sourced (hidden) by assets/demo.tape. A throwaway HOME and PATH, so the recording never touches your real
# Claude Code, Codex or Cursor config: `claude` and the browser opener are stubs, and every request goes to the
# simulated server in fake-server.mjs.
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DEMO="$(mktemp -d)"
mkdir -p "$DEMO/bin" "$DEMO/home/.codex" "$DEMO/home/.cursor" "$DEMO/home/orbit-app"
printf '#!/bin/sh\nexec node "%s/bin/jadectl.js" "$@"\n' "$REPO" > "$DEMO/bin/jadectl"
# `npx jadectl …` runs this checkout instead of downloading from npm.
printf '#!/bin/sh\n[ "$1" = jadectl ] && shift\nexec node "%s/bin/jadectl.js" "$@"\n' "$REPO" > "$DEMO/bin/npx"
# A stand-in `claude`: no `jade` server yet, and `claude mcp add` succeeds.
printf '#!/bin/sh\n[ "$2" = get ] && exit 1\nexit 0\n' > "$DEMO/bin/claude"
printf '#!/bin/sh\nexit 0\n' > "$DEMO/bin/open"
cp "$DEMO/bin/open" "$DEMO/bin/xdg-open"
chmod +x "$DEMO/bin/"*
unset CLAUDECODE CLAUDE_CODE_ENTRYPOINT JADE_KEY JADE_SERVER XDG_CONFIG_HOME
for v in $(env | sed -n 's/^\(CODEX_[A-Za-z0-9_]*\|CURSOR_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$v"; done
export HOME="$DEMO/home" PATH="$DEMO/bin:/usr/bin:/bin:$(dirname "$(command -v node)")"
export NODE_OPTIONS="--import=$REPO/scripts/demo/fake-server.mjs"
cd "$HOME/orbit-app" && git init -q
export PS1='\[\e[38;5;245m\]orbit-app\[\e[0m\] $ '
clear
