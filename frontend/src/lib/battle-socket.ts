/// <reference types="vite/client" />
import { t } from "./i18n";
import { ApiError, getToken } from "./api";
import type { MatchmakingPreferences, QueueState, RankedQueueResult } from "./battle-api";

type LeaveResult = { status: "LEFT_QUEUE"; removed: boolean };
type Ack = { ok: boolean; code?: string; message?: string; [key: string]: unknown };
type Socket = {
  connected: boolean;
  on(event: string, listener: (...args: any[]) => void): Socket;
  off(event: string, listener: (...args: any[]) => void): Socket;
  connect(): Socket;
  disconnect(): Socket;
  timeout(ms: number): { emit(event: string, payload: unknown, ack: (error: Error | null, result?: Ack) => void): void };
};
type SocketFactory = (origin: string, options: { auth: { token: string }; autoConnect: boolean; transports: string[]; reconnection: boolean; timeout: number }) => Socket;

export interface RankedSocketTransport {
  connected(): boolean;
  join(preferences: MatchmakingPreferences, signal: AbortSignal): Promise<RankedQueueResult>;
  resume(ticketId: string, signal: AbortSignal): Promise<QueueState>;
  leave(ticketId: string, signal: AbortSignal): Promise<LeaveResult>;
  onChange(handler: (event?: string) => void): void;
  close(): void;
}

export function battleServerOrigin() {
  const raw = import.meta.env?.VITE_BATTLE_SERVER_URL || window.location.origin;
  const url = new URL(raw, window.location.origin);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))))
    throw new Error(t("Invalid Battle server origin: use an HTTPS origin (HTTP only on localhost)"));
  return url.origin;
}

// Official client bundle is served by the configured persistent Socket.IO host.
// No third-party CDN and no custom Engine.IO wire protocol.
const loaders = new Map<string, Promise<SocketFactory>>();
function loadFactory(origin: string): Promise<SocketFactory> {
  const cached = loaders.get(origin);
  if (cached) return cached;
  const pending = new Promise<SocketFactory>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = origin + "/socket.io/socket.io.js";
    script.async = true;
    const fail = () => { clearTimeout(timer); script.remove(); reject(new ApiError(0, "SOCKET_UNAVAILABLE", t("The persistent Battle server is unavailable."))); };
    const timer = setTimeout(fail, 6000);
    script.onerror = fail;
    script.onload = () => {
      clearTimeout(timer);
      const factory = (window as Window & { io?: SocketFactory }).io;
      if (typeof factory !== "function") { fail(); return; }
      resolve(factory);
    };
    document.head.appendChild(script);
  });
  loaders.set(origin, pending);
  pending.catch(() => { if (loaders.get(origin) === pending) loaders.delete(origin); });
  return pending;
}

const cancelled = () => new ApiError(0, "REQUEST_CANCELLED", t("The request was cancelled."));
const unavailable = () => new ApiError(0, "SOCKET_UNAVAILABLE", t("Connect to the persistent Battle server before joining ranked matchmaking."));

export type PresenceSocket = { close: () => void };

/**
 * A long-lived presence socket for every authenticated page. It is separate
 * from the ranked queue socket: reloads and route changes keep the player
 * online, and only the last open tab starts the server's reconnect grace.
 */
export function createPresenceSocket(origin: string, factoryLoader = loadFactory): PresenceSocket {
  let socket: Socket | undefined;
  let closed = false;
  void (async () => {
    try {
      const factory = await factoryLoader(origin);
      if (closed) return;
      const token = getToken();
      if (!token) return;
      socket = factory(origin, {
        auth: { token },
        autoConnect: true,
        transports: ["websocket", "polling"],
        reconnection: true,
        timeout: 5000,
      });
      // Socket.IO retries on its own; the Worker heartbeat covers a dropped or
      // throttled socket, so this handler must not surface an application error.
      socket.on("connect_error", () => {});
    } catch {
      /* The Worker heartbeat below is still a presence signal. */
    }
  })();
  return { close: () => { closed = true; socket?.disconnect(); } };
}

export function createRankedSocket(origin: string, factoryLoader = loadFactory): RankedSocketTransport {
  let socket: Socket | undefined;
  let opening: Promise<Socket> | undefined;
  let closed = false;
  let change: (event?: string) => void = () => {};
  async function connect(signal: AbortSignal): Promise<Socket> {
    if (closed || signal.aborted) throw cancelled();
    if (socket?.connected) return socket;
    if (opening) return opening;
    const pending = (async () => {
      if (!socket) {
        const factory = await factoryLoader(origin);
        if (closed || signal.aborted) throw cancelled();
        const token = getToken();
        if (!token) throw new ApiError(401, "SESSION_INVALID", t("Sign in before joining ranked matchmaking."));
        socket = factory(origin, { auth: { token }, autoConnect: false, transports: ["websocket"], reconnection: true, timeout: 5000 });
        socket.on("ranked:probe", (ack: () => void) => { if (typeof ack === "function") ack(); });
        for (const name of ["connect", "disconnect", "battle:matched", "battle:lobby", "battle:cancelled", "ranked:connection-lost", "ranked:timeout"]) socket.on(name, () => change(name));
      }
      const current = socket;
      if (current.connected) return current;
      return new Promise<Socket>((resolve, reject) => {
        const cleanup = () => { clearTimeout(timer); current.off("connect", connected); current.off("connect_error", failed); signal.removeEventListener("abort", aborted); };
        const connected = () => { cleanup(); resolve(current); };
        const failed = () => { cleanup(); reject(unavailable()); };
        const aborted = () => { cleanup(); reject(cancelled()); };
        const timer = setTimeout(failed, 6000);
        current.on("connect", connected);
        current.on("connect_error", failed);
        signal.addEventListener("abort", aborted, { once: true });
        if (signal.aborted || closed) aborted(); else current.connect();
      });
    })();
    opening = pending;
    try { return await pending; }
    finally { if (opening === pending) opening = undefined; }
  }
  async function event<T>(name: string, payload: unknown, signal: AbortSignal): Promise<T> {
    const current = await connect(signal);
    if (closed || signal.aborted) throw cancelled();
    if (!current.connected) throw unavailable();
    return new Promise<T>((resolve, reject) => {
      const aborted = () => { reject(cancelled()); };
      signal.addEventListener("abort", aborted, { once: true });
      current.timeout(6000).emit(name, payload, (error, ack) => {
        signal.removeEventListener("abort", aborted);
        if (closed || signal.aborted) { reject(cancelled()); return; }
        if (error || !ack) { reject(new ApiError(0, "NETWORK_TIMEOUT", t("The matchmaking response was lost. Recover server state before retrying."))); return; }
        if (!ack.ok) { reject(new ApiError(ack.code === "SESSION_INVALID" ? 401 : 409, ack.code || "SOCKET_ERROR", ack.message || t("Matchmaking failed."))); return; }
        const { ok: _ok, ...result } = ack;
        resolve(result as T);
      });
    });
  }
  return {
    connected: () => Boolean(socket?.connected),
    join: (preferences, signal) => event<RankedQueueResult>("ranked:join", { ...preferences, measured: true }, signal),
    resume: (ticketId, signal) => event<QueueState>("ranked:resume", { ticketId, measured: true }, signal),
    leave: (ticketId, signal) => event<LeaveResult>("ranked:leave", { ticketId }, signal),
    onChange: handler => { change = handler; },
    close: () => { closed = true; change = () => {}; socket?.disconnect(); },
  };
}
