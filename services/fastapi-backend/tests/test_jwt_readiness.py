import hashlib
import hmac

from fastapi import FastAPI
from fastapi.testclient import TestClient

from jwt_readiness import router


KEY = "disposable-test-key-" + "x" * 40
NONCE = "a" * 64


def mac(secret, role, nonce=NONCE):
    return hmac.new(secret.encode("utf-8"),
                    ("worldofcodes:jwt-readiness:v1:" + role + ":" + nonce).encode(),
                    hashlib.sha256).hexdigest()


def test_internal_probe_requires_matching_secret(monkeypatch):
    monkeypatch.setenv("JWT_SECRET", KEY)
    monkeypatch.setenv("JWT_ACCESS_TTL_SECONDS", "3600")
    app = FastAPI()
    app.include_router(router)
    with TestClient(app) as client:
        path = "/internal/readiness/jwt"
        headers = {"x-woc-readiness-nonce": NONCE,
                   "x-woc-readiness-proof": mac(KEY, "request")}
        good = client.post(path, headers=headers)
        assert good.status_code == 200
        assert good.json() == {"proof": mac(KEY, "response")}
        assert good.headers["cache-control"] == "no-store"
        for bad in ({}, {**headers, "x-woc-readiness-proof": mac(KEY + "wrong", "request")},
                    {**headers, "x-woc-readiness-nonce": "b" * 64}):
            response = client.post(path, headers=bad)
            assert response.status_code == 503
            assert response.json() == {"status": "not_ready"}
        monkeypatch.delenv("JWT_SECRET")
        assert client.post(path, headers=headers).status_code == 503
        monkeypatch.setenv("JWT_SECRET", KEY)
        monkeypatch.setenv("JWT_ACCESS_TTL_SECONDS", "invalid")
        assert client.post(path, headers=headers).status_code == 503
        assert path not in client.get("/openapi.json").json()["paths"]
