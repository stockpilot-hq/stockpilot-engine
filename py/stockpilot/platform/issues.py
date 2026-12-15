"""The weekly live check's issues (spec #640): one open `needs-triage` issue per changed source, opened or updated with a comment. Public wording only:
a source's name and what differs in its answer's shape, never an owner's data. Written with the workflow's `GITHUB_TOKEN`."""
from __future__ import annotations

import json
import time

from .client import Client, Transport, urllib_transport
from .job import Policy

LABEL = "needs-triage"
API = "https://api.github.com/repos"
POLICY = Policy(retries=4, backoff=2.0, breaker=10**9)


def title_of(source: str) -> str:
    return f"Source changed: {source}"


class GithubIssues:
    def __init__(self, repo: str, token: str, transport: Transport | None = None, sleep=time.sleep):
        self.repo, self.token = repo, token
        self._client = Client(transport or urllib_transport, POLICY, "r0", sleep=sleep, source="github")

    def _call(self, method: str, path: str, body: dict | None = None):
        headers = {"Accept": "application/vnd.github+json", "Content-Type": "application/json", "Authorization": f"Bearer {self.token}"}
        res = self._client.call(f"{API}/{self.repo}{path}", method, json.dumps(body).encode() if body is not None else None, headers)
        return json.loads(res.body or b"null")

    def _open_issue(self, source: str) -> int | None:
        for issue in self._call("GET", f"/issues?state=open&labels={LABEL}&per_page=100"):
            if issue["title"] == title_of(source) and "pull_request" not in issue:
                return issue["number"]
        return None

    def report(self, source: str, what: str) -> int:
        """The number of the source's open issue: a new one, or the open one with a comment that it is still (or again) changed."""
        text = f"The weekly live check read `{source}` and its answer no longer has the shape recorded: {what}"
        if (found := self._open_issue(source)) is not None:
            self._call("POST", f"/issues/{found}/comments", {"body": text})
            return found
        made = self._call("POST", "/issues", {"title": title_of(source), "body": text + "\n\nThe live answer is in the live-check pull request. The adapter for this source has to read the new shape; then refresh the recording.", "labels": [LABEL]})
        return made["number"]
