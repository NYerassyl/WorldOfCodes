// Pure matchmaking policy. Inputs are normalized server-side queue tickets.
// The durable queue owns presence, expiration, reservation and problem selection.
export const MATCHMAKING_POLICY = Object.freeze({
  maxWaitMs: 600_000,
  heartbeatMs: 10_000,
  presenceLeaseMs: 30_000,
  disconnectGraceMs: 15_000,
  maxPingMs: 250,
  maxPingGapMs: 75,
});

export function ratingWindow(waitedMs) {
  const elapsed = Math.max(0, waitedMs);
  return elapsed < 15_000 ? 100 : elapsed < 30_000 ? 200 : elapsed < 60_000 ? 400 : Infinity;
}

const compatible = (a, b) => a === null || b === null || a === b;
const validPing = value => Number.isFinite(value) && value >= 0 && value <= MATCHMAKING_POLICY.maxPingMs;

// region is the server-authoritative judge/socket region, not client geolocation.
// null topic/difficulty means any; null ping is an explicitly unmeasured pool.
export function commonPreferences(a, b, now = Date.now()) {
  if (a.userId === b.userId || a.language !== b.language || a.region !== b.region ||
      !compatible(a.topicSlug, b.topicSlug) || !compatible(a.difficulty, b.difficulty)) return null;
  if (![a, b].every(t => Number.isFinite(t.rating) && Number.isFinite(t.joinedAt) &&
      t.joinedAt <= now && now - t.joinedAt < MATCHMAKING_POLICY.maxWaitMs)) return null;
  if (Math.abs(a.rating - b.rating) > Math.min(ratingWindow(now - a.joinedAt), ratingWindow(now - b.joinedAt))) return null;
  if (a.pingMs !== null || b.pingMs !== null) {
    if (!validPing(a.pingMs) || !validPing(b.pingMs) || Math.abs(a.pingMs - b.pingMs) > MATCHMAKING_POLICY.maxPingGapMs) return null;
  }
  return { language: a.language, topicSlug: a.topicSlug ?? b.topicSlug,
    difficulty: a.difficulty ?? b.difficulty, region: a.region };
}

export function orderedOpponents(tickets, candidate, now = Date.now()) {
  return tickets.filter(ticket => commonPreferences(candidate, ticket, now) !== null)
    .sort((a, b) => Math.abs(a.rating - candidate.rating) - Math.abs(b.rating - candidate.rating) ||
      Math.abs((a.pingMs ?? 0) - (candidate.pingMs ?? 0)) - Math.abs((b.pingMs ?? 0) - (candidate.pingMs ?? 0)) ||
      a.joinedAt - b.joinedAt || a.ticketId.localeCompare(b.ticketId));
}
