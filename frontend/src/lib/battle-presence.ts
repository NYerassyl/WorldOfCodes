import { getToken } from "./api";
import { heartbeatBattleActivity } from "./battle-api";
import { battleServerOrigin, createPresenceSocket } from "./battle-socket";

/**
 * Start the two independent presence signals used while the player is signed
 * in: a long-lived Socket.IO connection and an HTTP heartbeat in a Web Worker.
 * The socket is the fast signal; the Worker keeps beating when a background tab
 * throttles main-thread timers, so a live player is not mistaken for offline.
 */
export function startBattlePresence(): () => void {
  const token = getToken();
  if (!token) return () => {};
  let stopped = false;
  let socketCleanup = () => {};
  let worker: Worker | undefined;
  let fallbackTimer: ReturnType<typeof setInterval> | undefined;

  let endpoint = "/api/battle/activity";
  try {
    const origin = battleServerOrigin();
    endpoint = origin + "/api/battle/activity";
    socketCleanup = createPresenceSocket(origin).close;
  } catch {
    /* Arena reports an invalid Battle origin; the same-origin endpoint still works. */
  }

  const startFallback = () => {
    if (stopped || fallbackTimer !== undefined) return;
    void heartbeatBattleActivity().catch(() => {});
    fallbackTimer = setInterval(() => {
      void heartbeatBattleActivity().catch(() => {});
    }, 30_000);
  };

  // An immediate REST beat clears a disconnect as soon as the page mounts.
  void heartbeatBattleActivity().catch(() => {});
  try {
    worker = new Worker(new URL("./presence-worker.ts", import.meta.url), { type: "module" });
    worker.onerror = () => {
      worker?.terminate();
      worker = undefined;
      startFallback();
    };
    worker.postMessage({ type: "start", config: { url: endpoint, token, intervalMs: 15_000 } });
  } catch {
    startFallback();
  }

  return () => {
    stopped = true;
    if (fallbackTimer !== undefined) clearInterval(fallbackTimer);
    worker?.postMessage({ type: "stop" });
    worker?.terminate();
    socketCleanup();
  };
}
