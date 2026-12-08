type BeatConfig = { url: string; token: string; intervalMs: number };

let timer: ReturnType<typeof setInterval> | undefined;
let config: BeatConfig | undefined;

async function beat() {
  if (!config) return;
  try {
    await fetch(config.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: "{}",
      keepalive: true,
    });
  } catch {
    /* The next beat retries; the server keeps the grace window meanwhile. */
  }
}

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<{ type: "start"; config: BeatConfig } | { type: "stop" }>) => void) | null;
};

worker.onmessage = (event) => {
  const message = event.data;
  if (message?.type === "stop") {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    config = undefined;
    return;
  }
  if (message?.type !== "start") return;
  if (timer !== undefined) clearInterval(timer);
  config = message.config;
  void beat();
  // Worker timers are not subject to the background-tab one-minute clamp that
  // makes a main-thread setInterval an unreliable presence signal.
  timer = setInterval(() => void beat(), config.intervalMs);
};
