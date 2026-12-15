"""A fake Worker for the runtime tests: the ingest and model routes, in memory."""
import json

KEY = "k" * 40


class FakeRuntimeWorker:
    def __init__(self):
        self.ingested: dict[str, list] = {}    # table -> rows a Job kept through the ingest door
        self.cache: dict[str, str] = {}
        self.calls: list[tuple[str, str]] = []

    def transport(self, method, url, headers, body):
        path = "/" + url.split("/", 3)[3]
        self.calls.append((method, path.split("?")[0]))
        data = json.loads(body) if body else {}
        route = path.split("?")[0]
        if route == "/api/ingest":
            self.ingested.setdefault(data["table"], []).extend(data["rows"])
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
