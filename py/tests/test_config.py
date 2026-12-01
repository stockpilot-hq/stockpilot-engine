import pytest

from stockpilot import config


def write(root, yaml_text, env_text=""):
    (root / "config").mkdir()
    (root / "config" / "stockpilot.yaml").write_text(yaml_text)
    (root / ".env").write_text(env_text)


def test_reads_settings_and_secrets(tmp_path, monkeypatch):
    monkeypatch.delenv("CLAUDE_CODE_OAUTH_TOKEN", raising=False)
    write(tmp_path, "runner: claude\nuniverse:\n  liquidity_floor_cr: 1\n", "CLAUDE_CODE_OAUTH_TOKEN=hunter2\n")
    cfg = config.load(tmp_path)
    assert cfg.get("runner") == "claude"
    assert cfg.get("universe.liquidity_floor_cr") == 1
    assert cfg.secret("CLAUDE_CODE_OAUTH_TOKEN") == "hunter2"


def test_names_every_missing_secret_at_once(tmp_path, monkeypatch):
    for name in ("CLAUDE_CODE_OAUTH_TOKEN", "CLOUDFLARE_API_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    write(tmp_path, "secrets:\n  CLAUDE_CODE_OAUTH_TOKEN: from `claude setup-token`\n  CLOUDFLARE_API_TOKEN: from the Cloudflare dashboard\n")
    cfg = config.load(tmp_path)
    with pytest.raises(config.MissingSecrets) as err:
        cfg.require("CLAUDE_CODE_OAUTH_TOKEN", "CLOUDFLARE_API_TOKEN")
    msg = str(err.value)
    assert "CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`)" in msg
    assert "CLOUDFLARE_API_TOKEN (from the Cloudflare dashboard)" in msg


def test_environment_overrides_env_file(tmp_path, monkeypatch):
    write(tmp_path, "{}\n", "CLAUDE_CODE_OAUTH_TOKEN=from-file\n")
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "from-env")
    assert config.load(tmp_path).secret("CLAUDE_CODE_OAUTH_TOKEN") == "from-env"
