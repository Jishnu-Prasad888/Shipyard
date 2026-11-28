#!/usr/bin/env bash
# Installs `shipyard-cli` and `shipyard-serve`, and the Shipyard skill for
# coding agents (Claude Code, OpenCode, GitHub Copilot CLI, Codex, and any
# agent reading ~/.agents/skills).
#
#   scripts/install-cli.sh                 # binaries in ~/.local/bin
#   BIN_DIR=/usr/local/bin scripts/install-cli.sh
#
# Needs Python 3.8+ (for shipyard-cli) and a Rust toolchain (to build
# shipyard-serve, unless SHIPYARD_SERVE points at an existing binary).
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_DIR="${BIN_DIR:-$HOME/.local/bin}"
SKILL_SRC="$REPO/skills/shipyard"

say() { printf '%s\n' "$*"; }

# 1. shipyard-serve: the storage engine every command goes through.
if [ -n "${SHIPYARD_SERVE:-}" ]; then
  SERVE="$SHIPYARD_SERVE"
else
  say "Building shipyard-serve (release)…"
  [ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
  cargo build --release --quiet --manifest-path "$REPO/src-tauri/Cargo.toml" \
    -p shipyard-core --bin shipyard-serve
  SERVE="$REPO/src-tauri/target/release/shipyard-serve"
fi
mkdir -p "$BIN_DIR"
install -m 755 "$SERVE" "$BIN_DIR/shipyard-serve"

# 2. shipyard-cli: the command agents and people run.
install -m 755 "$SKILL_SRC/scripts/shipyard.py" "$BIN_DIR/shipyard-cli"
say "Installed $BIN_DIR/shipyard-cli and $BIN_DIR/shipyard-serve"

# 3. The skill, for every agent whose config folder exists. ~/.claude/skills
#    is also read by OpenCode.
installed=()
install_skill() {
  local dest="$1/shipyard"
  mkdir -p "$dest"
  cp -R "$SKILL_SRC/." "$dest/"
  find "$dest" -name __pycache__ -type d -prune -exec rm -rf {} +
  installed+=("$dest")
}
install_skill "$HOME/.claude/skills"
[ -d "$HOME/.copilot" ] && install_skill "$HOME/.copilot/skills"
[ -d "$HOME/.codex" ] && install_skill "$HOME/.codex/skills"
[ -d "$HOME/.agents" ] && install_skill "$HOME/.agents/skills"
for d in "${installed[@]}"; do say "Installed skill: $d"; done

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) say "Note: $BIN_DIR is not on your PATH; add it so agents can run shipyard-cli." ;;
esac

if command -v shipyard-cli >/dev/null 2>&1 || [ -x "$BIN_DIR/shipyard-cli" ]; then
  "$BIN_DIR/shipyard-cli" where || true
fi

cat <<'TIP'

For agents without skill support, add this to their instructions
(AGENTS.md, GEMINI.md, .cursorrules, …):

  Shipyard (my project manager) is managed with `shipyard-cli`. Run
  `shipyard-cli --help` and `shipyard-cli tree` first; use ids from the output;
  ask me before any `delete`.
TIP
