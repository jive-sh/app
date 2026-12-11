#!/usr/bin/env bash
set -euo pipefail

event=$GITHUB_EVENT_PATH
rm -f paired-preview.json
if ! jq -e '.pull_request.head.repo.full_name == "jive-sh/app"' "$event" >/dev/null; then
  exec jive-app-expo cicd build
fi

branch=$(jq -er '.pull_request.head.ref' "$event")
app=$(jq -er '.pull_request.head.sha | select(test("^[0-9a-f]{40}$"))' "$event")
pr=$(jq -er '.pull_request.number | numbers' "$event")
source ci/public-preview-pr.sh
candidates=$(server_pr_candidates "$branch")
server=
while read -r number; do
  [[ -n $number ]] || continue
  candidate=$(public_pr server "$number")
  if jq -e --arg branch "$branch" '.open and .repo == "jive-sh/server" and .branch == $branch' <<<"$candidate" >/dev/null; then
    [[ -z $server ]] || { echo "Multiple open server PRs for $branch" >&2; exit 1; }
    server=$(jq -er '.sha' <<<"$candidate")
    server_pr=$number
  fi
done < <(jq -r '.[]' <<<"$candidates")
if [[ -z $server ]]; then
  exec jive-app-expo cicd build
fi

registry=https://registry.npmjs.org/@jive-sh/server-client
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
status=$(curl -sS --max-time 30 -o "$tmp/manifest" -w '%{http_code}' "$registry/preview-${server:0:8}")
if [[ $status == 404 ]]; then
  message="Expo preview blocked. Server client for $server has not been published (app $app)."
  echo "::error::$message"
  echo "$message" >> "$GITHUB_STEP_SUMMARY"
  exit 1
fi
[[ $status == 200 ]] || { echo "Preview registry returned HTTP $status" >&2; exit 1; }
tarball=$(jq -er --arg prefix "$registry/-/server-client-" '.dist.tarball | select(startswith($prefix))' "$tmp/manifest")
curl -fsS --max-time 30 "$tarball" | tar -xzO package/index.js > "$tmp/client"

# Read the generated JSON literals without executing code from the tarball.
read_export() {
  sed -n "s/^export const $1 = \(.*\);$/\1/p" "$tmp/client" | jq -es 'select(length == 1) | first'
}
read_export deployment | jq -e --arg server "$server" '.environment == "Preview" and .sourceCommitSha == $server' >/dev/null
cloud=$(read_export convexUrl | jq -er 'select(test("^https://[a-z0-9-]+\\.convex\\.cloud$"))')
site=$(read_export convexSiteUrl | jq -er '.')
[[ $site == "${cloud%.cloud}.site" && $cloud != https://adventurous-viper-740.convex.cloud ]] || exit 1
origin="https://jive-sh--pr-$pr-${app:0:8}.expo.app"
jq -n --arg origin "$origin" --arg cloud "$cloud" --arg site "$site" \
  --argjson serverPr "$server_pr" --arg appCommit "$app" --arg serverCommit "$server" \
  '{ $serverPr, $origin, $cloud, $site, $appCommit, $serverCommit }' > paired-preview.json
export EXPO_PUBLIC_PAIRED_CLOUD="$cloud" EXPO_PUBLIC_PAIRED_SITE="$site" EXPO_PUBLIC_PAIRED_ORIGIN="$origin"
jive-app-expo cicd build
