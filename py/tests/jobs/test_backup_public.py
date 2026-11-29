"""The nightly backup on the public runner: encrypts with the public key only, reads with a read-only handle, logs counts."""
import json
import subprocess

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from stockpilot import vault
from stockpilot.jobs import backup as job
from stockpilot.jobs.backup import __main__ as cli
from stockpilot.jobs.backup import ghapp
from stockpilot.jobs.backup.d1 import D1

PASSWORD = "correct horse battery"
SECRET_WORD = "plaintext-marker-xyz"
DATA = {**{t: [] for t in job.REQUIRED}, "calls": [{"id": 1, "symbol": SECRET_WORD}]}


@pytest.fixture(scope="module")
def keys():
    return vault.create_keys(PASSWORD)


@pytest.fixture
def remote(tmp_path):
    path = tmp_path / "vault.git"
    subprocess.run(["git", "init", "-q", "--bare", str(path)], check=True)
    return str(path)


@pytest.fixture
def public_folder(tmp_path, keys):
    """What the public repo holds: the public key and nothing else."""
    folder = tmp_path / "config"
    folder.mkdir()
    (folder / "vault.pub").write_text(keys.recipient + "\n")
    return folder


class Fake:
    def __init__(self, data):
        self.data = data

    def tables(self):
        return list(self.data)

    def pages(self, table):
        yield self.data[table]

    def replace(self, table, rows):
        self.data[table] = rows

    def count(self, table):
        return len(self.data[table])


def _files(remote, tmp_path):
    out = subprocess.run(["git", "--git-dir", remote, "ls-tree", "--name-only", "vault-v3"], capture_output=True, text=True, check=True)
    return out.stdout.split()


def test_encrypt_only_push_carries_no_key_and_no_plaintext_and_the_password_still_opens_it(tmp_path, remote, public_folder, keys):
    public = vault.Keys.load_public(public_folder)
    assert public.sealed_identity == b""
    calls = []
    job.backup(Fake(DATA), remote, public, tmp_path / "w", calls.append, lambda *a, **k: None)
    assert _files(remote, tmp_path) == ["README.md", "vault.tar.gz.age"]
    blob = subprocess.run(["git", "--git-dir", remote, "show", "vault-v3:vault.tar.gz.age"], capture_output=True, check=True).stdout
    assert SECRET_WORD.encode() not in blob
    with pytest.raises(vault.VaultError):
        vault.restore(remote, PASSWORD, tmp_path / "x", "vault-v3")          # no sealed key in the commit, none given
    vault.restore(remote, PASSWORD, tmp_path / "out", "vault-v3", identity=keys.sealed_identity)
    assert SECRET_WORD in (tmp_path / "out" / "d1" / "calls.jsonl").read_text()
    assert not (tmp_path / "w").exists()                                      # plaintext folder is gone


def test_the_drill_opens_an_archive_when_the_folder_has_the_sealed_key(tmp_path, remote, public_folder, keys):
    (public_folder / "vault-identity.age").write_bytes(keys.sealed_identity)   # password-sealed: safe to commit
    job.backup(Fake(DATA), remote, vault.Keys.load_public(public_folder), tmp_path / "w", lambda b: None, lambda *a, **k: None)
    target = Fake({t: [] for t in DATA})
    assert job.drill(target, remote, PASSWORD, tmp_path / "s", lambda b: None, lambda *a, **k: None)["ok"] is True
    assert target.data == DATA


def test_read_only_handle_sends_selects_and_nothing_else():
    sent = []

    def post(url, headers, body):
        sent.append(json.loads(body)["sql"])
        return {"success": True, "result": [{"results": []}]}

    d1 = D1("a", "d", "t", post=post, read_only=True)
    d1.query("select 1")
    for sql in ("delete from calls", "insert into calls values (1)", "drop table calls", "pragma writable_schema=1"):
        with pytest.raises(RuntimeError, match="read-only"):
            d1.query(sql)
    with pytest.raises(RuntimeError):
        d1.replace("calls", [{"id": 1}])
    assert sent == ["select 1"]


def test_nightly_refuses_a_runner_that_holds_the_password_or_a_write_token(monkeypatch, capsys):
    monkeypatch.setenv("STOCKPILOT_API_URL", "http://x")
    monkeypatch.setenv("STOCKPILOT_INGEST_KEY", "k")
    monkeypatch.setenv("VAULT_PASSWORD", "p")
    assert cli.main(["x", "nightly"]) == 2
    assert "VAULT_PASSWORD" in capsys.readouterr().err


def test_nightly_logs_table_counts_only(tmp_path, remote, public_folder, monkeypatch, capsys):
    monkeypatch.setenv("STOCKPILOT_API_URL", "http://x")
    monkeypatch.setenv("STOCKPILOT_INGEST_KEY", "k")
    monkeypatch.setenv("VAULT_REMOTE", remote)
    monkeypatch.setenv("VAULT_KEYS", str(public_folder))
    for n in ("CF_ACCOUNT_ID", "D1_PRODUCTION_ID", "CF_D1_READ_TOKEN"):
        monkeypatch.setenv(n, "v")
    for n in cli.FORBIDDEN:
        monkeypatch.delenv(n, raising=False)
    made = {}
    monkeypatch.setattr(cli, "D1", lambda *a, **k: made.update(k=k) or Fake(DATA))
    monkeypatch.setattr(cli, "send_beat", lambda *a, **k: None)
    monkeypatch.setattr(cli, "_door_report", lambda door: lambda body: None)
    assert cli.main(["x", "nightly"]) == 0
    assert made["k"]["read_only"] is True
    out = capsys.readouterr()
    assert "calls: 1" in out.out and SECRET_WORD not in out.out + out.err
    assert _files(remote, tmp_path) == ["README.md", "vault.tar.gz.age"]


def test_the_bot_token_is_minted_from_a_signed_app_jwt():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
    seen = {}

    def post(url, headers):
        seen.update(url=url, auth=headers["authorization"])
        return {"token": "tok"}

    assert ghapp.installation_token("7", "9", pem, post) == "tok"
    assert seen["url"].endswith("/app/installations/9/access_tokens")
    head, body, sig = seen["auth"].removeprefix("Bearer ").split(".")
    pad = lambda s: s + "=" * (-len(s) % 4)  # noqa: E731
    import base64
    key.public_key().verify(base64.urlsafe_b64decode(pad(sig)), f"{head}.{body}".encode(), padding.PKCS1v15(), hashes.SHA256())
    assert json.loads(base64.urlsafe_b64decode(pad(body)))["iss"] == "7"
    assert ghapp.remote_url("o/r", "tok") == "https://x-access-token:tok" + "@github.com/o/r.git"


def test_the_drill_opens_an_encrypt_only_archive_with_the_sealed_key_it_is_given(tmp_path, remote, public_folder, keys):
    job.backup(Fake(DATA), remote, vault.Keys.load_public(public_folder), tmp_path / "w", lambda b: None, lambda *a, **k: None)
    target = Fake({t: [] for t in DATA})
    done = job.drill(target, remote, PASSWORD, tmp_path / "s", lambda b: None, lambda *a, **k: None, keys.sealed_identity)
    assert done["ok"] and target.data == DATA
