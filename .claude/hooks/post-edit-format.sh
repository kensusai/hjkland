#!/bin/sh
# PostToolUse hook.
# Formats the file the agent just edited, using the detected formatter.
input=$(cat)
file=$(printf '%s' "$input" | sed -n 's/.*"file_path"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)
[ -n "$file" ] && [ -f "$file" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
case "$file" in
  *.js | *.jsx | *.mjs | *.cjs | *.ts | *.tsx | *.json | *.css | *.scss | *.md | *.yml | *.yaml) npx prettier --write "$file" >/dev/null 2>&1 || true ;;
esac
exit 0
