"""The recordings' old layout (a body file per request, a `.status` sidecar beside it) and the one-time conversion to bundles.
Kept as test support so the conversion stays checkable: `test_recording_bundles.py` replays old and new side by side."""
import hashlib
import json
import re
import zipfile
from pathlib import Path
from urllib.parse import urlsplit

from stockpilot.platform.client import ReplayMiss, Request, Response

MANIFEST_ABOUT = ("Real source answers in the replay layout: stockpilot.platform.client.replay_transport(<this folder>). One bundle per source per year, "
                  "<host>/<year>.zip, a member per request named <request hash>.<HTTP status>; each entry's path is its bundle. set is recent (about 400 trading "
                  "days, `symbols`) or long (older days, `long_symbols`); trimmed_to says how a file was cut; refused and dropped entries have no file. "
                  "counts[*].earliest_ok is the earliest day answered.")


def legacy_path(root: Path, url: str) -> Path:
    u = urlsplit(url)
    return root / u.netloc / hashlib.sha1((u.path + "?" + u.query).encode()).hexdigest()[:20]


def legacy_replay(root):
    """The old transport: a request answers from its file, the status from the sidecar (200 when there is none)."""
    root = Path(root)

    def answer(req: Request) -> Response:
        p = legacy_path(root, req.url)
        if not p.exists():
            raise ReplayMiss(req.url)
        sidecar = p.with_name(p.name + ".status")
        return Response(int(sidecar.read_text()) if sidecar.exists() else 200, p.read_bytes())

    return answer


def _year(key, recorded_year: str) -> str:
    """The year a recorded request is about (its key names a day, or a stock and a day); a request about no day files under the recording's year."""
    m = re.search(r"\b((?:19|20)\d\d)\b", str(key))
    return m.group(1) if m else recorded_year


def convert(old: Path, new: Path) -> int:
    """Rewrite the old layout under `old` as bundles under `new`, answers unchanged; returns the number of answers."""
    manifest = json.loads((old / "MANIFEST.json").read_text())
    recorded_year = manifest["recorded_at"][:4]
    year_of = {e["path"]: _year(e["key"], recorded_year) for e in manifest["entries"] if e.get("path")}
    bundles: dict[tuple[str, str], list[tuple[str, bytes]]] = {}
    for body in sorted(p for p in old.glob("*/*") if p.suffix != ".status"):
        rel = f"{body.parent.name}/{body.name}"
        sidecar = body.with_name(body.name + ".status")
        status = int(sidecar.read_text()) if sidecar.exists() else 200
        bundles.setdefault((body.parent.name, year_of.get(rel, recorded_year)), []).append((f"{body.name}.{status}", body.read_bytes()))
    for (host, year), members in bundles.items():
        (new / host).mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(new / host / f"{year}.zip", "w", zipfile.ZIP_DEFLATED) as z:
            for name, data in members:
                z.writestr(zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)
    for e in manifest["entries"]:
        if e.get("path"):
            e["path"] = f"{e['path'].split('/')[0]}/{year_of[e['path']]}.zip"
    manifest["about"] = MANIFEST_ABOUT
    (new / "MANIFEST.json").write_text(json.dumps(manifest, indent=1) + "\n")
    (new / "PLAN.json").write_bytes((old / "PLAN.json").read_bytes())
    return sum(len(m) for m in bundles.values())
