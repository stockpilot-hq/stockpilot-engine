"""`python -m stockpilot.jobs.move <account1|account2|preview>`: what the `move` workflow runs.

Settings come from the workflow's environment (docs/cutover-v3.md names each). A dry run (`preview`) needs no
front-door or Worker settings. Nothing printed comes from a table.
"""
import os
import re
import shutil
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from stockpilot import vault
from stockpilot.jobs import backup as backup_job
from stockpilot.jobs.backup.d1 import D1

from . import ACCOUNTS, HOLD_MINUTES, MoveError, Ports, move
from .cloud import Cloud, deploy_frontdoor, pkcs8

ROOT = Path(__file__).resolve().parents[4]
DEFAULT_ORIGIN = {"account1": "https://stockpilot-app.stockpilotgn.workers.dev"}
PRIVATE_REPO = "stockpilot-hq/stockpilot"
ENGINE_REPO = "stockpilot-hq/stockpilot-engine"


def toml_value(root: Path, file: str, key: str) -> str:
    m = re.search(rf'^{key}\s*=\s*"([^"]+)"', (root / file).read_text(), re.M)
    if not m:
        raise MoveError(f"{file} has no {key}.")
    return m.group(1)


def migration_files(root: Path = ROOT) -> list[tuple[str, str]]:
    """Every api/src/<area>/migrations/*.sql, ordered by file name: the order `pnpm gen` gives wrangler."""
    files = [p for p in (root / "api/src").glob("*/migrations/*.sql") if p.parent.parent.name != "generated"]
    return [(p.name, p.read_text(encoding="utf-8")) for p in sorted(files, key=lambda p: p.name)]


def day_jobs(root: Path = ROOT) -> int:
    """The most one normal day's Jobs write: the sum of the datasets' day budgets (contract/src/datasets.ts)."""
    text = (root / "contract/src/datasets.ts").read_text()
    return sum(int(n.replace("_", "")) for n in re.findall(r"^\s*writeBudget:\s*([\d_]+)", text, re.M))


def need(env, *names: str) -> list[str]:
    missing = [n for n in names if not env.get(n)]
    if missing:
        raise MoveError("Not set in the workflow: " + ", ".join(missing) + ". Nothing was changed.")
    return [env[n] for n in names]


def main(argv: list[str]) -> int:
    env = os.environ
    target = argv[1] if len(argv) > 1 else ""
    source = env.get("LIVE_ACCOUNT") or "account1"
    dry = target == "preview"
    try:
        if source not in ACCOUNTS:
            raise MoveError(f"LIVE_ACCOUNT is {source!r}; it must be account1 or account2.")
        cloud = Cloud()

        def d1(which: str, write: bool = False) -> D1:
            if which == "account1":
                acct, tok = need(env, "CF_ACCOUNT_ID", "CF_ACCOUNT1_TOKEN")
                return D1(acct, env.get("D1_PRODUCTION_ID") or toml_value(ROOT, "wrangler.toml", "database_id"), tok)
            if which == "account2":
                acct, tok = need(env, "CF_ACCOUNT2_ID", "CF_ACCOUNT2_TOKEN")
                return D1(acct, toml_value(ROOT, "wrangler.account2.toml", "database_id"), tok)
            acct, ident, tok = need(env, "CF_ACCOUNT_ID", "D1_PREVIEW_ID", "CF_D1_PREVIEW_TOKEN")
            return D1(acct, ident, tok)

        src, dst = d1(source), d1(target)
        remote, password = need(env, "VAULT_REMOTE", "VAULT_PASSWORD")
        keys = vault.Keys.load(Path(env.get("VAULT_KEYS", "config")))
        door = env.get("FRONTDOOR_URL") or "https://stockpilotgn.pages.dev"
        (hold_key,) = need(env, "HOLD_KEY")
        origin = {a: env.get(f"APP_ORIGIN_{a.upper()}") or DEFAULT_ORIGIN.get(a, "") for a in ACCOUNTS}
        worker = toml_value(ROOT, "wrangler.toml", "name")
        accounts = {"account1": env.get("CF_ACCOUNT_ID", ""), "account2": env.get("CF_ACCOUNT2_ID", "")}
        tokens = {"account1": env.get("CF_ACCOUNT1_TOKEN", ""), "account2": env.get("CF_ACCOUNT2_TOKEN", "")}
        pages_acct, pages_tok = env.get("CLOUDFLARE_ACCOUNT_ID", ""), env.get("CLOUDFLARE_API_TOKEN", "")
        if not dry:
            need(env, "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "BOT_APP_ID", "BOT_INSTALLATION_ID", "BOT_APP_KEY", "SP_BOT_KEY")
            if not origin[target]:
                raise MoveError(f"APP_ORIGIN_{target.upper()} (the target Worker's address) is not set.")
            pkcs8(env["BOT_APP_KEY"])     # refuse a wrong key before anything is held
        report_door = lambda doc: cloud.report(door, hold_key, doc)  # noqa: E731

        def snapshot():
            """The backup Job on the live account, then the vault read back: what the restore loads and checks."""
            work = Path(tempfile.mkdtemp(prefix="sp-move-"))
            try:
                backup_job.backup(src, remote, keys, work / "b", lambda b: None, lambda *a, **k: None)
                scratch = work / "r"
                vault.restore(remote, password, scratch, backup_job.branch())
                import json
                tables = json.loads((scratch / backup_job.FOLDER / "manifest.json").read_text())["tables"]
                keep = Path(tempfile.mkdtemp(prefix="sp-move-keep-"))
                shutil.copytree(scratch / backup_job.FOLDER, keep / "d1")
                return keep / "d1", tables
            finally:
                shutil.rmtree(work, ignore_errors=True)

        def origin_deploy():
            deploy_frontdoor({**env, "CLOUDFLARE_API_TOKEN": pages_tok, "CLOUDFLARE_ACCOUNT_ID": pages_acct})

        def set_origin(value):
            if value == "target":
                value = origin[target]
            cloud.set_origin(pages_acct, pages_tok, "stockpilotgn", value, origin_deploy)

        def give_secrets():
            for name, var in (("GITHUB_APP_ID", "BOT_APP_ID"), ("GITHUB_INSTALLATION_ID", "BOT_INSTALLATION_ID"),
                              ("GITHUB_APP_KEY", "BOT_APP_KEY")):
                cloud.put_secret(accounts[target], tokens[target], worker, name, env[var])

        def set_live(account, on):
            cloud.put_secret(accounts[account], tokens[account], worker, "SP_LIVE", "1" if on else "0")

        old_vars = {}

        def set_variables(account):
            token = env.get("MOVE_VARS_TOKEN")
            if not token:
                return [f"set engine variables APP_URL={origin[account]} and LIVE_ACCOUNT={account}",
                        f"set private-repo variable LIVE_ACCOUNT={account}"]
            for repo, name, value in ((ENGINE_REPO, "APP_URL", origin[account]), (ENGINE_REPO, "LIVE_ACCOUNT", account),
                                      (PRIVATE_REPO, "LIVE_ACCOUNT", account)):
                old_vars[(repo, name)] = cloud.get_variable(repo, token, name)
                cloud.set_variable(repo, token, name, value)
            return []

        def revert_variables():
            for (repo, name), value in old_vars.items():
                if value is not None:
                    cloud.set_variable(repo, env["MOVE_VARS_TOKEN"], name, value)

        ports = Ports(
            source=src, target=dst, migrations=migration_files(),
            snapshot=snapshot,
            hold=lambda on: cloud.hold(door, hold_key, on, HOLD_MINUTES),
            report=report_door,
            now=lambda: datetime.now(timezone.utc),
            day_jobs=day_jobs(),
            # The target account's count: the preview database lives on account 1, so a dry run reads account 1's App.
            used_today=lambda: cloud.used_today(origin["account1" if dry else target], env.get("HEALTH_SECRET")) if origin["account1" if dry else target] else None,
            indexes=src.indexes,
            give_secrets=give_secrets, get_origin=lambda: cloud.get_origin(pages_acct, pages_tok, "stockpilotgn"), set_origin=set_origin,
            health=lambda: cloud.health(door), set_live=set_live,
            dispatched=lambda: cloud.prove_dispatch(origin[target], env["SP_BOT_KEY"], env.get("GH_TOKEN", "")),
            set_variables=set_variables, revert_variables=revert_variables,
        )
        doc = move(ports, target, source)
    except MoveError as err:
        print(f"move failed: {err}", file=sys.stderr)
        return 1
    print(f"move {doc['state']}: {target}" + (" (dry run)" if dry else ""))
    for step in doc["owner_steps"]:
        print(f"OWNER STEP: {step}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
