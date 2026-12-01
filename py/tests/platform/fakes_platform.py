"""A fake source for Job platform tests: it refuses, slows down, flaps and answers a 200 error page."""
import threading
import time

from stockpilot.platform.client import Response
from stockpilot.platform.job import Job, Output, Policy, Source


class FakeSource:
    """transport(request) -> Response. `script[url]` is a list of answers served in order; the last repeats."""

    def __init__(self, script: dict[str, list[Response]], refuse_runners: frozenset[str] = frozenset(), delay: float = 0.0):
        self.script = script
        self.refuse_runners = refuse_runners
        self.delay = delay
        self.calls: list[tuple[str, str]] = []  # (runner, url)
        self.headers: list[dict] = []
        self._lock = threading.Lock()
        self.running = 0
        self.peak = 0

    def __call__(self, req) -> Response:
        with self._lock:
            self.calls.append((req.runner, req.url))
            self.headers.append(dict(req.headers))
            self.running += 1
            self.peak = max(self.peak, self.running)
        try:
            if self.delay:
                time.sleep(self.delay)
            if req.runner in self.refuse_runners:
                return Response(403, b"refused")
            answers = self.script.get(req.url)
            if answers is None:
                return Response(404, b"")
            with self._lock:
                answer = answers[0] if len(answers) == 1 else answers.pop(0)
            return answer
        finally:
            with self._lock:
                self.running -= 1


def ok(body: bytes, **headers) -> Response:
    return Response(200, body, headers)


def feed_job(name: str = "feed", urls: list[str] | None = None, after: tuple[str, ...] = (), policy: Policy | None = None, boom: bool = False) -> Job:
    """A Job over lines `key,value`. Its error pages start with `<html`."""
    urls = urls or ["https://feed.test/a", "https://feed.test/b"]

    def transform(raw):
        if boom:
            raise ValueError("transform blew up")
        rows = []
        for f in raw["feed"]:
            for line in f.body.decode().splitlines():
                k, v = line.split(",")
                rows.append({"key": k, "value": int(v)})
        return rows

    pol = policy or Policy(retries=3, backoff=0.01, breaker=50, min_interval=0.0, reject=lambda r: "error page" if r.body.startswith(b"<html") else None)
    return Job(
        name=name,
        sources={"feed": Source("feed", urls, pol)},
        transform=transform,
        output=Output(table=f"{name}_t", key=("key",), columns={"key": "string", "value": "int64"}),
        after=after,
    )
