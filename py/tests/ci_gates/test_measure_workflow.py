"""measure.yml (v3.3 #330) starts only by hand, may name PREVIEW_URL, and never the production address, the ingest key or a Cloudflare secret."""
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from gates import workflow_triggers as wt  # noqa: E402


def measure(step="curl -s ${{ vars.PREVIEW_URL }}/api/_probe/cache", on=None):
    doc = {"name": "measure", "on": on or {"workflow_dispatch": None}, "jobs": {"probe": {"runs-on": "x", "steps": [{"run": step}]}}}
    return {"measure.yml": yaml.safe_dump(doc)}


def test_the_preview_address_is_allowed():
    assert wt.check(measure()) == []


def test_production_address_ingest_key_and_cloudflare_secrets_are_refused():
    for step in ("curl ${{ vars.APP_URL }}/api/x", "echo ${{ secrets.INGEST_HMAC_KEY }}", "echo ${{ secrets.CF_API_TOKEN }}"):
        assert any("measure.yml" in p for p in wt.check(measure(step))), step


def test_only_a_manual_start_is_allowed():
    assert wt.check(measure(on={"workflow_dispatch": None, "schedule": [{"cron": "0 1 * * *"}]}))
    assert wt.check(measure(on={"push": {"branches": ["main"]}}))


def test_the_real_workflow_passes_the_gate():
    assert wt.check_dir(ROOT / ".github/workflows") == []
