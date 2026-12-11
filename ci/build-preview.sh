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
matches=$(curl -fsS --max-time 30 -G https://api.github.com/repos/jive-sh/server/pulls \
  --data-urlencode "head=jive-sh:$branch" --data-urlencode state=open)
server=$(jq -er --arg branch "$branch" '
  map(select(.head.repo.full_name == "jive-sh/server" and .head.ref == $branch)) |
  if length == 0 then "unpaired"
  elif length == 1 then .[0].head.sha | select(test("^[0-9a-f]{40}$"))
  else error("Multiple open server PRs for this branch") end' <<<"$matches")
if [[ $server == unpaired ]]; then
  exec jive-app-expo cicd build
fi

server_pr=$(jq -er --arg sha "$server" '.[] | select(.head.sha == $sha) | .number' <<<"$matches")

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
