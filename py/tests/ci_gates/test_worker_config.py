"""The Worker configs (v3.2, #297; cron v4 #518): no duties queue, a cron only in production (at most 5 triggers, dispatch only), static files skip the Worker, Smart Placement on in production."""
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
CONFIGS = ["wrangler.toml", "wrangler.account2.toml"]


def load(name):
    return tomllib.loads((ROOT / name).read_text())


def test_no_config_has_a_queue_and_only_production_has_a_cron():
    for name in CONFIGS:
        cfg = load(name)
        assert "queues" not in cfg, name
        if name != "wrangler.account2.toml":  # a second Worker with a cron would dispatch every run twice
            assert "triggers" not in cfg, name


def test_production_cron_triggers_fit_the_free_plan():
    crons = load("wrangler.account2.toml")["triggers"]["crons"]
    assert 1 <= len(crons) <= 5 and len(set(crons)) == len(crons)


def test_static_files_skip_the_worker():
    for name in CONFIGS:
        first = load(name)["assets"]["run_worker_first"]
        assert "/*" not in first, name
        assert "/api/*" in first, name
        assert all(p.startswith(("/api/", "/login", "/logout", "/data/", "/kite/")) for p in first), (name, first)


def test_every_worker_page_route_runs_the_worker_first():
    """A page route the Worker answers (the Kite sign-in and its callback) must be listed, or the web build's not-found page answers it."""
    for name in CONFIGS:
        assert "/kite/*" in load(name)["assets"]["run_worker_first"], name


def test_smart_placement_is_on_in_production():
    assert load("wrangler.account2.toml")["placement"] == {"mode": "smart"}
