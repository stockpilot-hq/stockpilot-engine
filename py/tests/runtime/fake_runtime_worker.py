"""A fake Worker for the runtime tests: the begin/end, ingest and model routes, in memory."""
import json

KEY = "k" * 40


class FakeRuntimeWorker:
    def __init__(self):
        self.runs: dict[str, dict] = {}        # key -> row
        self.ingested: dict[str, list] = {}    # dataset -> rows a Job kept through the ingest door
        self.cache: dict[str, str] = {}
        self.calls: list[tuple[str, str]] = []
        self.refuse_begin: tuple[int, str] | None = None

    def transport(self, method, url, headers, body):
        path = "/" + url.split("/", 3)[3]
        self.calls.append((method, path.split("?")[0]))
        data = json.loads(body) if body else {}
        route = path.split("?")[0]
        if route == "/api/job/begin":
            if self.refuse_begin:
                return self.refuse_begin[0], {"error": self.refuse_begin[1]}
            key = f"{data['kind']}|{data['subject']}|{data.get('day', '*')}"
            if key in self.runs and self.runs[key]["status"] in ("running", "done") and not data.get("rerun"):
                return 409, {"error": f"duplicate: {key}"}
            self.runs[key] = {"status": "running", "run_id": data["run_id"], "range": (data.get("from"), data.get("to"))}
            return 200, {"run_id": data["run_id"], "key": key, "started_at": "2026-11-27T10:00:00+05:30",
                         "expected_seconds": 12, "range": {"from": data.get("from"), "to": data.get("to")}}
        if route == "/api/job/end":
            for row in self.runs.values():
                if row["run_id"] == data["run_id"]:
                    row.update(status=data["status"], error=data.get("error"), result=data.get("result"))
                    return 200, {"ok": True, "retry_at": None}
            return 404, {"error": "no running Job"}
        if route == "/api/ingest":
            self.ingested.setdefault(data["dataset"], []).extend(data["rows"])
            return 200, {"accepted": len(data["rows"]), "held_back": 0}
        if route == "/api/model/claim":
            if (k := (data["kind"], data["model"], data["brief_hash"])) and str(k) in self.cache:
                return 200, {"cached": True, "answer": self.cache[str(k)]}
            return 200, {"cached": False}
        if route == "/api/model/answer":
            self.cache[str((data["kind"], data["model"], data["brief_hash"]))] = data["answer"]
            return 200, {"ok": True}
        if route == "/api/heartbeat":
            return 400, {"error": "unknown part"}
        return 404, {"error": "no route"}
