"""The Worker configs (v3.2, #297): no cron, no duties queue, static files skip the Worker, Smart Placement on in production."""
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
CONFIGS = ["wrangler.toml", "wrangler.account2.toml", "wrangler.preview.toml"]


def load(name):
    return tomllib.loads((ROOT / name).read_text())


def test_no_config_has_a_cron_or_a_queue():
    for name in CONFIGS:
        cfg = load(name)
        assert "triggers" not in cfg, name
        assert "queues" not in cfg, name


def test_static_files_skip_the_worker():
    for name in CONFIGS:
        first = load(name)["assets"]["run_worker_first"]
        assert "/*" not in first, name
        assert "/api/*" in first, name
        assert all(p.startswith(("/api/", "/login", "/logout", "/data/")) for p in first), (name, first)


def test_smart_placement_is_on_in_production():
    assert load("wrangler.account2.toml")["placement"] == {"mode": "smart"}
