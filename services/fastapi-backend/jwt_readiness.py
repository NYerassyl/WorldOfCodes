"""Internal key-agreement probe; no users, JWT issuance or database writes."""
import hashlib
import hmac
import re

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from auth_security import _jwt_settings
from errors import DomainError

router = APIRouter()
_HEX = re.compile(r"[a-f0-9]{64}")
_DOMAIN = "worldofcodes:jwt-readiness:v1:"


def _mac(key: bytes, role: str, nonce: str) -> str:
    return hmac.new(key, (_DOMAIN + role + ":" + nonce).encode("utf-8"),
                    hashlib.sha256).hexdigest()


@router.post("/internal/readiness/jwt", include_in_schema=False)
def jwt_readiness(request: Request):
    headers = {"Cache-Control": "no-store"}
    failure = lambda: JSONResponse({"status": "not_ready"}, status_code=503,
                                   headers=headers)
    nonce = request.headers.get("x-woc-readiness-nonce", "")
    proof = request.headers.get("x-woc-readiness-proof", "")
    if not _HEX.fullmatch(nonce) or not _HEX.fullmatch(proof):
        return failure()
    try:
        secret, _ttl = _jwt_settings()
    except DomainError:
        return failure()
    key = secret.encode("utf-8")
    # Do not act as an unauthenticated signing oracle.
    if not hmac.compare_digest(proof, _mac(key, "request", nonce)):
        return failure()
    return JSONResponse({"proof": _mac(key, "response", nonce)}, headers=headers)
