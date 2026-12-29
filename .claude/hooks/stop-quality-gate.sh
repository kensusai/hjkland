#!/bin/sh
# Stop hook quality gate.
# Blocks the agent from ending its turn while the static checks fail.
input=$(cat)
# stop_hook_active means the previous Stop was already blocked once — let the
# turn end instead of looping forever.
case "$input" in
  *'"stop_hook_active":true'* | *'"stop_hook_active": true'*) exit 0 ;;
esac
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
# Nothing changed in the working tree → nothing to gate.
if command -v git >/dev/null 2>&1 && git rev-parse --git-dir >/dev/null 2>&1; then
  [ -z "$(git status --porcelain)" ] && exit 0
fi
if ! out=$(npm run lint 2>&1); then
  { echo 'Quality gate failed: `npm run lint` — fix the failures before finishing.'; echo "$out"; } >&2
  exit 2
fi
if ! out=$(npm run typecheck 2>&1); then
  { echo 'Quality gate failed: `npm run typecheck` — fix the failures before finishing.'; echo "$out"; } >&2
  exit 2
fi
exit 0
