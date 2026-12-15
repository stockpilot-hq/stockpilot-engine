"""Run one CI gate. Usage: python tools/gates/run.py <privacy|never-order>

Prints problems (never matched text) and exits 1 on any. On the merge queue (no PR in the event) the PR-only gates pass:
the PR already passed them, and the queue's own run still has to finish green so `gate` is not skipped.
"""
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
from gates import never_order, privacy  # noqa: E402



def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout


def event():
    path = os.environ.get("GITHUB_EVENT_PATH")
    return json.loads(Path(path).read_text()) if path else {}


def pr_of(ev):
    return ev.get("pull_request")


def base_sha(ev):
    pr = pr_of(ev)
    return pr["base"]["sha"] if pr else ev.get("merge_group", {}).get("base_sha") or ev.get("before") or "origin/main"


def api(path):
    req = urllib.request.Request(f"https://api.github.com{path}", headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}", "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req) as r:
        return json.load(r)


def read_head(path):
    p = ROOT / path
    return p.read_text(errors="replace") if p.is_file() else None


def zip_findings(paths, deny):
    """The members of each added or changed zip, as the branch holds it."""
    return [f for path in paths if (ROOT / path).is_file() for f in privacy.scan_zip(path, (ROOT / path).read_bytes(), deny)]


def gate_privacy(ev):
    deny = privacy.load_deny_terms(os.environ.get("PRIVACY_DENY_LIST"))
    pr = pr_of(ev) or {}
    diff = git("diff", "--unified=0", f"{base_sha(ev)}...HEAD")
    zips = git("diff", "--name-only", "--diff-filter=AM", f"{base_sha(ev)}...HEAD", "--", "*.zip").splitlines()
    return [str(f) for f in privacy.scan_pr(pr.get("title"), pr.get("body"), diff, deny, read=read_head) + zip_findings(zips, deny)]


def gate_never_order(ev):
    return [str(f) for f in never_order.scan_files(ROOT, never_order.tracked_files(ROOT))]


GATES = {"privacy": gate_privacy, "never-order": gate_never_order}


def main(name):
    try:
        problems = GATES[name](event())
    except privacy.NoDenyList as e:
        problems = [str(e)]
    for p in problems:
        print(f"{name}: {p}")
    print(f"{name}: {'FAIL' if problems else 'ok'}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
