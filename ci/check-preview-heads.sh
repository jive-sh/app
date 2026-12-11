#!/usr/bin/env bash
set -euo pipefail
[[ $GITHUB_EVENT_NAME == pull_request && $JIVE_DEPLOY_ENVIRONMENT == Preview ]]
branch=$(jq -er '.pull_request.head.ref' "$GITHUB_EVENT_PATH")
pr=$(jq -er '.pull_request.number | numbers' "$GITHUB_EVENT_PATH")
server_pr=$(jq -er '.serverPr | numbers' paired-preview.json)
source ci/public-preview-pr.sh
for repo in app server; do
  number=$pr
  if [[ $repo == server ]]; then number=$server_pr; fi
  commit=$(jq -er --arg key "${repo}Commit" '.[$key] | select(test("^[0-9a-f]{40}$"))' paired-preview.json)
  public_pr "$repo" "$number" |
    jq -e --arg repo "jive-sh/$repo" --arg branch "$branch" --arg sha "$commit" '
      .open and .repo == $repo and .branch == $branch and .sha == $sha
    ' >/dev/null || { echo "::error::Preview blocked. Could not confirm $repo PR $number at $commit"; exit 1; }
done
jq -e --argjson context "$JIVE_PIPELINE_CONTEXT" '.appCommit == $context.sourceCommitSha' paired-preview.json >/dev/null
