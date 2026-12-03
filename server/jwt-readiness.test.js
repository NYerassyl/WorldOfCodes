import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { checkSharedJwtSecret } from "./jwt-readiness.js";

const config = { fastapiInternalUrl: "http://127.0.0.1:8000", authProxyTimeoutMs: 8000 };
const key = "disposable-test-key-" + "x".repeat(40);
const mac = (secret, role, nonce) => createHmac("sha256", secret)
  .update("worldofcodes:jwt-readiness:v1:" + role + ":" + nonce).digest("hex");
function upstream(secret, { replay, malformed } = {}) {
  return async (url, options) => {
    assert.equal(url.pathname, "/internal/readiness/jwt");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "error");
    const nonce = options.headers["x-woc-readiness-nonce"];
    if (options.headers["x-woc-readiness-proof"] !== mac(secret, "request", nonce))
      return new Response("{}", { status: 503 });
    return Response.json({ proof: malformed ? "bad" :
      mac(secret, "response", replay ?? nonce) });
  };
}

test("readiness proves matching runtime key and fails closed on mismatch or bad upstream", async () => {
  const old = process.env.JWT_SECRET;
  try {
    process.env.JWT_SECRET = key;
    assert.equal(await checkSharedJwtSecret(config, { fetchImpl: upstream(key) }), true);
    assert.equal(await checkSharedJwtSecret(config, { fetchImpl: upstream(key + "wrong") }), false);
    assert.equal(await checkSharedJwtSecret(config, { fetchImpl: upstream(key, { replay: "0".repeat(64) }) }), false);
    assert.equal(await checkSharedJwtSecret(config, { fetchImpl: upstream(key, { malformed: true }) }), false);
    assert.equal(await checkSharedJwtSecret(config, { fetchImpl: async () => { throw Error("offline"); } }), false);
    assert.equal(await checkSharedJwtSecret({ ...config, fastapiInternalUrl: "http://localhost/path" }, { fetchImpl: upstream(key) }), false);
    delete process.env.JWT_SECRET;
    assert.equal(await checkSharedJwtSecret(config, { fetchImpl: upstream(key) }), false);
    process.env.JWT_SECRET = "short";
    assert.equal(await checkSharedJwtSecret(config, { fetchImpl: upstream(key) }), false);
  } finally {
    if (old === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = old;
  }
});
