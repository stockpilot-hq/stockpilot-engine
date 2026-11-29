"""`python -m stockpilot.jobs.backup backup|drill`: what the private workflows run.

backup reads production D1 and pushes the vault; drill restores the vault into the preview D1. Settings come from the
workflow's environment; nothing is printed that came from a table.
"""
import hashlib
import hmac
import json
import os
import sys
import tempfile
from pathlib import Path

from stockpilot import vault
from stockpilot.heartbeat import beat as send_beat
from stockpilot.io import Door
from stockpilot.jobs import backup as job
from stockpilot.jobs.backup import ghapp
from stockpilot.jobs.backup.d1 import D1


def _door_report(door: Door):
    def report(body: dict) -> None:
        raw = json.dumps(body).encode()
        headers = {"content-type": "application/json", "x-signature": hmac.new(door.key.encode(), raw, hashlib.sha256).hexdigest()}
        status, _ = door.transport("POST", door.base_url + "/api/backup", headers, raw)
        if status >= 300:
            raise RuntimeError(f"POST /api/backup answered {status}")
    return report


# What the public runner must not hold: the vault password and any token that can write a database.
FORBIDDEN = ("VAULT_PASSWORD", "CF_D1_PREVIEW_TOKEN", "CF_D1_ARCHIVE_TOKEN", "CLOUDFLARE_API_TOKEN")


def public_remote(env) -> str:
    """The vault repo's address: `VAULT_REMOTE` as given, else the bot's token built from `VAULT_REPO` and the BOT_* keys."""
    if env.get("VAULT_REMOTE"):
        return env["VAULT_REMOTE"]
    token = ghapp.installation_token(env["BOT_APP_ID"], env["BOT_INSTALLATION_ID"], env["BOT_APP_KEY"])
    return ghapp.remote_url(env["VAULT_REPO"], token)


def main(argv: list[str]) -> int:
    which = argv[1] if len(argv) > 1 else ""
    env, door = os.environ, Door.from_env()
    if which == "nightly" and (held := [n for n in FORBIDDEN if env.get(n)]):
        print("The public runner holds a secret it must not have: " + ", ".join(held), file=sys.stderr)
        return 2
    remote = public_remote(env) if which == "nightly" else env["VAULT_REMOTE"]

    def beat(part, ok, error=None):
        send_beat(door, part, ok=ok, error=error, every=job.DUE[part])

    lost = []

    def report(body):
        try:
            _door_report(door)(body)
        except Exception as err:  # noqa: BLE001 (a lost report must not hide the Job's own result; the beat still goes)
            lost.append(body)
            print(f"report not sent: {type(err).__name__}", file=sys.stderr)

    work = Path(tempfile.mkdtemp(prefix="sp-d1-")) / "w"
    if which == "backup":
        keys = vault.Keys.load(Path(env.get("VAULT_KEYS", "config")))
        source = D1(env["CF_ACCOUNT_ID"], env["D1_PRODUCTION_ID"], env["CF_D1_READ_TOKEN"])
        job.backup(source, remote, keys, work, report, beat)
    elif which == "nightly":   # the public runner: read-only database token, public key, no password, counts in the log
        keys = vault.Keys.load_public(Path(env.get("VAULT_KEYS", "config")))
        source = D1(env["CF_ACCOUNT_ID"], env["D1_PRODUCTION_ID"], env["CF_D1_READ_TOKEN"], read_only=True)
        counts = job.backup(source, remote, keys, work, report, beat)
        for table, rows in sorted(counts.items()):
            print(f"{table}: {rows}")
    elif which == "drill":
        target = D1(env["CF_ACCOUNT_ID"], env["D1_PREVIEW_ID"], env["CF_D1_PREVIEW_TOKEN"])
        sealed = Path(env.get("VAULT_KEYS", "config")) / "vault-identity.age"   # an encrypt-only push carries no key of its own
        job.drill(target, remote, env["VAULT_PASSWORD"], work, report, beat, sealed.read_bytes() if sealed.exists() else None)
    else:
        print("usage: python -m stockpilot.jobs.backup backup|nightly|drill", file=sys.stderr)
        return 2
    if lost:   # the backup is pushed, but /api/backup cannot show it: the run is red, not green
        print("The Job finished but its report did not reach the API.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
