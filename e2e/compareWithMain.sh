#!/usr/bin/env bash
# For one check run: the same suites on unchanged main, built here, then on this branch.
set -uo pipefail
suites="e2e/signIn.test.ts e2e/layout.test.ts"
git fetch --quiet --depth 1 origin main
git worktree add --quiet .e2e/main FETCH_HEAD
(
  cd .e2e/main
  git log -1 --format='MAIN %H'
  mkdir -p .e2e
  cp -r ../browsers .e2e/browsers
  bun install --frozen-lockfile > /dev/null 2>&1
  bun run jive:cicd:build > /dev/null 2>&1
  echo "MAIN build exited with this code: $?"
  PLAYWRIGHT_BROWSERS_PATH=.e2e/browsers bun test $suites 2>&1 | sed 's/^/MAIN /'
)
PLAYWRIGHT_BROWSERS_PATH=.e2e/browsers bun test $suites 2>&1 | sed 's/^/BRANCH /'
exit 1
