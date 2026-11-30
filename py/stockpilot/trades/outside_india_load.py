"""One-time load of outside-India holdings into owner data (#305), through the signed door.

The file is JSON `{"holdings": [...], "lots": [...]}` in the shapes of contract `OutsideIndiaLoad`. It holds
owner figures, so it must live outside the repo: a path inside the repo (links followed) is refused before the file
is read. Sending the same file again changes nothing. The lasting writer is a documents Job (#313).

Run on the VM, once:
    STOCKPILOT_API_URL=... STOCKPILOT_INGEST_KEY=... uv run --frozen --project py \
        python -m stockpilot.trades.outside_india_load /home/vm/private/outside.json
"""

import json
import sys
from pathlib import Path

from ..io import Door

REPO = Path(__file__).resolve().parents[3]


class InsideRepo(RuntimeError):
    pass


def run(path: Path, door: Door, repo: Path = REPO) -> dict:
    real = Path(path).resolve()
    if real.is_relative_to(repo.resolve()):
        raise InsideRepo(f"{path} is inside the repo; keep owner figures outside it")
    data = json.loads(real.read_text())
    return door.load_outside_india(data.get("holdings", []), data.get("lots", []))


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: outside_india_load <path to the JSON file, outside the repo>", file=sys.stderr)
        return 2
    try:
        done = run(Path(argv[1]), Door.from_env())
    except InsideRepo as err:
        print(err, file=sys.stderr)
        return 1
    print(f"loaded {done['holdings']} holdings and {done['lots']} lots")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
