"""Resolve endpoints from the server abstract's published client for the paired PR head."""
import io
import json
import os
from pathlib import Path
import re
import tarfile
from urllib.parse import urlencode
from urllib.request import urlopen

event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
pr = event["pull_request"]
def build_without_pair():
    Path("paired-preview.json").unlink(missing_ok=True)
    print("No paired server PR. Building for audit only.", flush=True)
    os.execvp("jive-app-expo", ["jive-app-expo", "cicd", "build"])

if pr["head"]["repo"]["full_name"] != "jive-sh/app":
    build_without_pair()
query = urlencode({"head": "jive-sh:" + pr["head"]["ref"], "state": "open"})
with urlopen("https://api.github.com/repos/jive-sh/server/pulls?" + query, timeout=30) as response:
    matches = [p for p in json.load(response) if p["head"]["repo"]["full_name"] == "jive-sh/server"]
if not matches:
    build_without_pair()
if len(matches) != 1:
    raise SystemExit("Open a same-branch jive-sh/server PR and deploy its preview first.")
sha = matches[0]["head"]["sha"]
if not re.fullmatch("[0-9a-f]{40}", sha):
    raise SystemExit("Invalid paired server commit")
registry = "https://registry.npmjs.org/@jive-sh/server-client"
with urlopen(f"{registry}/preview-{sha[:8]}", timeout=30) as response:
    package = json.load(response)
tarball = package["dist"]["tarball"]
if not tarball.startswith(registry + "/-/server-client-"):
    raise SystemExit("Unexpected preview client registry")
with urlopen(tarball, timeout=30) as response:
    with tarfile.open(fileobj=io.BytesIO(response.read()), mode="r:gz") as archive:
        client = archive.extractfile("package/index.js").read().decode()

def exported(name):
    line = re.search(r"^export const " + name + r" = (.+);$", client, re.MULTILINE)
    return json.loads(line.group(1))

deployment = exported("deployment")
cloud = exported("convexUrl")
site = exported("convexSiteUrl")
if deployment["environment"] != "Preview" or deployment["sourceCommitSha"] != sha:
    raise SystemExit("The published client does not belong to the paired server change")
if not re.fullmatch(r"https://[a-z0-9-]+\.convex\.cloud", cloud) or site != cloud.removesuffix(".cloud") + ".site" or "adventurous-viper-740" in cloud:
    raise SystemExit("Expected matching, isolated Convex preview endpoints")
origin = f"https://jive-sh--pr-{int(pr['number'])}-{pr['head']['sha'][:8]}.expo.app"
meta = dict(origin=origin, cloud=cloud, site=site, serverCommit=sha)
Path("paired-preview.json").write_text(json.dumps(meta))
os.environ.update(EXPO_PUBLIC_PAIRED_CLOUD=cloud, EXPO_PUBLIC_PAIRED_SITE=site, EXPO_PUBLIC_PAIRED_ORIGIN=origin)
os.execvp("jive-app-expo", ["jive-app-expo", "cicd", "build"])
