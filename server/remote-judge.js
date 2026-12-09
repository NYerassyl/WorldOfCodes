import { AppError } from "../services/learning-backend/src/lib/errors.js";

/**
 * Judge client for hosts without Docker (Vercel). It forwards the whole judge
 * job to a judge worker (server/judge-worker.js) over HTTPS and returns the
 * worker's verdict. A worker that cannot be reached is JUDGE_UNAVAILABLE, never
 * a made-up verdict, so no submission is stored and nothing is rewarded.
 */
export const MIN_SECRET_LENGTH = 32;

export function validateRemoteJudgeConfig({ url, secret }) {
  let endpoint;
  try {
    endpoint = new URL("/judge", url);
  } catch {
    throw new Error("JUDGE_URL must be an absolute URL");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  if (endpoint.protocol !== "https:" && !(local && endpoint.protocol === "http:"))
    throw new Error("JUDGE_URL must use https (http is only allowed for localhost)");
  if (typeof secret !== "string" || secret.length < MIN_SECRET_LENGTH)
    throw new Error(`JUDGE_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
  return endpoint;
}

export function createRemoteJudge({ url, secret, timeoutMs = 200000, fetchImpl = fetch }) {
  const endpoint = validateRemoteJudgeConfig({ url, secret });
  const unavailable = () =>
    new AppError(503, "JUDGE_UNAVAILABLE", "The judge service is not reachable; no verdict was stored");
  return async function remoteJudge(job) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
        body: JSON.stringify(job),
        signal: controller.signal,
      });
    } catch {
      throw unavailable();
    } finally {
      clearTimeout(timer);
    }
    let body = null;
    try {
      body = await response.json();
    } catch {
      /* not JSON: treated as unavailable below */
    }
    if (response.status === 200 && body && typeof body.result === "object" && body.result !== null) return body.result;
    // The worker reports judge-side problems in the usual error shape; keep the ones a caller can act on.
    const code = body?.error?.code;
    if ([400, 503].includes(response.status) && typeof code === "string" && /^[A-Z_]{3,40}$/.test(code))
      throw new AppError(response.status, code, String(body.error.message ?? "Judge request failed").slice(0, 200));
    throw unavailable();
  };
}
