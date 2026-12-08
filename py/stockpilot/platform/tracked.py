"""The stocks the owners hold or watch, from the Worker's signed read (`GET /api/ingest/tracked`): the shared seam of the Jobs that treat them
apart (`model_read` reads each daily, `recompute` calls each again when it moves). Symbols and ISINs only; no account, quantity or price leaves the Worker."""
import os

from stockpilot.io import Door
from stockpilot.runtime.client import JobClient

TRACKED_PATH = "/api/ingest/tracked"


def tracked(master: list[dict], door: Door | None = None) -> set[str] | None:
    """ISINs of every holding and watched stock (symbols are placed through the master list). None where there is no Worker to ask (a dry run,
    a local run): the owners' lists are then unknown."""
    if door is None and not (os.environ.get("STOCKPILOT_API_URL") and os.environ.get("STOCKPILOT_INGEST_KEY")):
        return None
    status, body = JobClient(door or Door.from_env()).post(TRACKED_PATH, method="GET")
    if status >= 300:
        raise RuntimeError(f"the tracked-stocks read answered {status}")
    by_symbol = {m["nse_symbol"]: m["isin"] for m in master if m.get("nse_symbol") and not m.get("delisted_on")}
    return set(body.get("isins", [])) | {by_symbol[s] for s in body.get("symbols", []) if s in by_symbol}
