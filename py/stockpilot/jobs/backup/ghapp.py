"""A short-lived GitHub App installation token, minted on the runner, so the bot can push the vault branch.

RSA-signed JWT (10 minutes) -> POST /app/installations/{id}/access_tokens. The token never reaches a log: git errors in
`vault.py` name the step only. `post` is passed in so tests need no network."""
import base64
import json
import time
import urllib.request
from collections.abc import Callable

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

Post = Callable[[str, dict[str, str]], dict]


def _post(url: str, headers: dict[str, str]) -> dict:
    with urllib.request.urlopen(urllib.request.Request(url, data=b"", headers=headers, method="POST"), timeout=30) as res:
        return json.loads(res.read())


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def app_jwt(app_id: str, pem: str, now: float | None = None) -> str:
    at = int(now if now is not None else time.time())
    head = _b64(json.dumps({"alg": "RS" + "256", "typ": "JWT"}).encode())
    body = _b64(json.dumps({"iat": at - 60, "exp": at + 540, "iss": str(app_id)}).encode())
    key = serialization.load_pem_private_key(pem.encode(), password=None)
    sig = key.sign(f"{head}.{body}".encode(), padding.PKCS1v15(), hashes.SHA256())
    return f"{head}.{body}.{_b64(sig)}"


def installation_token(app_id: str, installation_id: str, pem: str, post: Post = _post) -> str:
    out = post(f"https://api.github.com/app/installations/{installation_id}/access_tokens",
               {"authorization": f"Bearer {app_jwt(app_id, pem)}", "accept": "application/vnd.github+json",
                "x-github-api-version": "2022-11-28", "user-agent": "stockpilot-backup"})
    token = out.get("token")
    if not token:
        raise RuntimeError("GitHub gave the bot no token.")
    return token


def remote_url(repo: str, token: str) -> str:
    return f"https://x-access-token:{token}" + "@github.com/" + f"{repo}.git"
