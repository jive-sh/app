# Read GitHub's public PR pages without using the runner's anonymous REST quota.
# Keep the URLs in error messages public, and fail closed if the page shape changes.
public_pr() {
  local repo=$1 number=$2 url
  [[ $repo == app || $repo == server ]] && [[ $number =~ ^[1-9][0-9]*$ ]] || return 1
  url="https://github.com/jive-sh/$repo/pull/$number"
  curl -fsS --max-time 30 "$url" |
    sed -n 's|^ *<script type="application/json" data-target="react-app.embeddedData">\(.*\)</script>.*$|\1|p' |
    jq -ecs --argjson number "$number" '
      map(.payload.pullRequestsLayoutRoute.pullRequest | objects) | select(length == 1) | first |
      select(.number == $number and (.headSha | test("^[0-9a-f]{40}$"))) |
      {number, open: (.state == "OPEN" or .state == "DRAFT"),
       repo: (.headRepositoryOwnerLogin + "/" + .headRepositoryName), branch: .headBranch, sha: .headSha}
    ' || { echo "Could not read PR metadata from $url" >&2; return 1; }
}

server_pr_candidates() {
  local url=https://github.com/jive-sh/server/pulls
  curl -fsSG --max-time 30 -H 'Accept: application/json' \
    --data-urlencode "q=is:pr is:open head:$1" "$url" |
    jq -ec '.payload.repoPullsDashboardContentRoute |
      if .currentPage == 1 and .openCount == 0 then []
      elif .currentPage == 1 and .totalPages == 1 and (.results | type) == "array"
           and .openCount == (.results | length)
      then [.results[].number | select(type == "number")]
      else error("Incomplete public PR search results") end' ||
    { echo "Could not read open server PRs from $url" >&2; return 1; }
}
