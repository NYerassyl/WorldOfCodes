import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { jwtSecret } from "../services/learning-backend/src/auth/session.js";

const HEX = /^[a-f0-9]{64}$/;
const DOMAIN = "worldofcodes:jwt-readiness:v1:";
const mac = (key, role, nonce) =>
  createHmac("sha256", key).update(DOMAIN + role + ":" + nonce, "utf8").digest("hex");

// A fresh, domain-separated challenge. Never use an account JWT or database row
// for this check, and never return either MAC or the nonce to the public caller.
export async function checkSharedJwtSecret(config, { fetchImpl = fetch } = {}) {
  try {
    const key = jwtSecret();
    const base = new URL(config.fastapiInternalUrl);
    if (!["http:", "https:"].includes(base.protocol) || base.username ||
        base.password || base.pathname !== "/" || base.search || base.hash) return false;
    const nonce = randomBytes(32).toString("hex");
    const response = await fetchImpl(new URL("/internal/readiness/jwt", base), {
      method: "POST",
      headers: {
        accept: "application/json",
        "x-woc-readiness-nonce": nonce,
        "x-woc-readiness-proof": mac(key, "request", nonce),
      },
      signal: AbortSignal.timeout(Math.min(config.authProxyTimeoutMs, 5000)),
      redirect: "error",
      cache: "no-store",
    });
    if (response.status !== 200) return false;
    const raw = await response.text();
    if (Buffer.byteLength(raw) > 1024) return false;
    const proof = JSON.parse(raw)?.proof;
    if (typeof proof !== "string" || !HEX.test(proof)) return false;
    return timingSafeEqual(
      Buffer.from(proof, "hex"),
      Buffer.from(mac(key, "response", nonce), "hex"),
    );
  } catch {
    // No secrets, proofs, URLs, exception details or upstream bodies in logs.
    return false;
  }
}
