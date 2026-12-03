# Assignment 8 — JWT runtime readiness (GPT2)

This is **JWT key agreement only**, not whole-application readiness. It is
independent of PostgreSQL, migration state, accounts, Docker Judge and Battle.

The Express production service exposes `GET /api/readiness/jwt`. It uses its
actual JWT verifier's key loader and calls the configured FastAPI internal
origin, using a fresh cryptographically random nonce and authenticated
domain-separated HMAC-SHA256 challenge. FastAPI uses its actual JWT settings
and authenticates the request before responding with a role-separated proof.
Express verifies the response against its own key in constant time. The public
endpoint returns only a status and boolean; the secret, JWT, nonce and proofs
are never part of the public response. The internal route is not exposed in
OpenAPI and must remain on the private FastAPI service. No new shared key,
tables, token, account, migration or session is created.

After GPT1 reviews/merges and deploys the change to **both** services, run from
a network with access to the deployed application:

```sh
curl --fail-with-body --silent --show-error --max-time 15 \
  -w '\nHTTP %{http_code}\n' \
  https://worldofcodes.vercel.app/api/readiness/jwt
```

Expected HTTP 200, `Cache-Control: no-store`:

```json
{"status":"ready","checks":{"jwtSharedSecret":true}}
```

HTTP 503 / `jwtSharedSecret:false` means runtime key agreement was not
established: missing/short key, invalid FastAPI JWT TTL, different key,
incorrect binding, unavailable service, timeout or invalid response.
A 404 indicates the route is not deployed. A DNS/network failure is not a
service HTTP response and cannot establish readiness. Never print or share
the values of `JWT_SECRET` or internal proof headers. To avoid replay, each
request generates a fresh nonce. Keep the internal binding private and use
secure transport as appropriate for the hosting environment. This check
demonstrates matching valid keys for the responding runtime instances at
that time; repeat after rollout or secret rotation. It is not proof of key
entropy, database health, login or logout success.

CI adds positive, offline and mismatched runtime checks to the existing
isolated PostgreSQL site JWT workflow. No production keys are needed.
Production sign-off requires an observed 200 on the deployed revision.
