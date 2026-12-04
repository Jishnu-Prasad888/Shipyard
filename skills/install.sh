#!/bin/sh
# Installs Shipyard's agent skills (shipyard, permission-levels) for coding agents.
#
#   sh skills/install.sh                 # Claude Code, Codex and Gemini CLI, for your user
#   sh skills/install.sh --claude        # only Claude Code  (~/.claude/skills)
#   sh skills/install.sh --codex         # Codex             (~/.agents/skills)
#   sh skills/install.sh --gemini        # Gemini CLI        (~/.gemini/skills)
#   sh skills/install.sh --project DIR   # into a repository: DIR/.claude/skills and DIR/.agents/skills
#   sh skills/install.sh --link          # symlink instead of copy, so `git pull` updates them
#
# Codex reads ~/.agents/skills; Gemini CLI reads ~/.gemini/skills and ~/.agents/skills.
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
SKILLS="shipyard permission-levels"
TARGETS=""
LINK=0
PROJECT=""

while [ $# -gt 0 ]; do
  case "$1" in
    --claude) TARGETS="$TARGETS $HOME/.claude/skills" ;;
    --codex) TARGETS="$TARGETS $HOME/.agents/skills" ;;
    --gemini) TARGETS="$TARGETS $HOME/.gemini/skills" ;;
    --project) shift; PROJECT=$(cd "$1" && pwd); TARGETS="$TARGETS $PROJECT/.claude/skills $PROJECT/.agents/skills" ;;
    --link) LINK=1 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done
[ -n "$TARGETS" ] || TARGETS="$HOME/.claude/skills $HOME/.agents/skills"

for dir in $TARGETS; do
  mkdir -p "$dir"
  for s in $SKILLS; do
    rm -rf "${dir:?}/$s"
    if [ "$LINK" = 1 ]; then ln -s "$HERE/$s" "$dir/$s"; else cp -R "$HERE/$s" "$dir/$s"; fi
  done
  echo "Installed $SKILLS into $dir"
done

command -v node >/dev/null 2>&1 || echo "Note: permission-levels draws pictures with Node 18+, which was not found on PATH."
echo "Restart your agent (or run /skills reload in Gemini CLI) to pick them up."
