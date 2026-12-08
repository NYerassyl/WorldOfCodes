# Ranked rating system (GPT 2)

Status: implemented on top of GPT 3's match rules (`docs/contracts.md`).
Implementation lives in `services/learning-backend/src/battle/{rating,ranks,service}.js`;
the additive migrations are `prisma/migrations/20261208160000_rating_seasons`,
`prisma/migrations/20261208170000_match_player_last_active` and
`prisma/migrations/20261208190000_match_player_disconnect_grace`.

## Rules

| Rule | Implementation |
| --- | --- |
| Match rules | Owned by `rules.js`: 30-minute limit, 3 submissions per player, winner = fastest accepted, draw when both fail or time expires. Rating code reads these values and does not define its own TTL. |
| Provisional rating | First 10 ranked matches use `K = 64`; afterwards `K = 32` (`kFactorFor`). Stats come from the `MatchPlayer.matchesBefore` snapshot taken when the match starts. |
| Win-streak bonus | Starts on the third consecutive win: +2, +4, then capped at +6 (`streakBonus`). Only the winner's gain is increased. |
| Large rating gap | Within 200 points the full stake applies; beyond that the multiplier falls linearly and floors at 0.5 at 1200 points (`gapDamping`). Both sides are damped symmetrically. |
| Draw | Draws and time-expiry draws keep both rating totals unchanged; only `draws` and `matchesPlayed` increase and `ratingDelta` is recorded as `0`. |
| Disconnect / forfeit | Explicit forfeit uses `POST /battle/matches/:id/forfeit`; the quitter loses 1.5x the normal stake (minimum 10) and gets an `abandons` increment while the opponent wins normally. A live disconnect starts a **60-second reconnect grace** (`BATTLE_DISCONNECT_GRACE_SECONDS`, 5–300). A reconnect inside the window continues the same match; when it expires the opponent wins without waiting for the 30-minute limit. Both windows expired -> no winner and a fixed -10 each (double abandon). A pending judge attempt blocks the forfeit until its verdict. Friendly forfeits never modify rating. |
| Lobby cancel | A PENDING ready lobby that expires or is abandoned becomes CANCELLED and never changes rating. |
| Season | UTC quarters (`2026-Q4`). Overall `Rating` stays all-time; `SeasonRating` starts at 1000 and is written only by ranked settlement. |
| Leagues | Bronze 0-1099, Silver 1100-1249, Gold 1250-1399, Platinum 1400-1549, Diamond 1550-1699, Master 1700-1849, Grandmaster 1850+. |
| Leaderboard | `GET /battle/leaderboard` defaults to the current `SeasonRating`; `?season=all` reads the all-time `Rating`. Only ranked settlement writes either table. |

Edge cases: rating cannot go below 0 (`Math.max(-row.points, delta)`); a
decisive Elo result never moves less than 1 point.

## Match expiry, disconnect and reconnect

`startedAt` is set only when both players press Ready; the 30-minute clock comes
from `MATCH_RULES.timeLimitMinutes`. `sweepExpiredMatches` releases stale
in-flight attempt markers and settles only matches whose players are all online
and have no pending attempt:

1. a pending attempt or an unresolved reconnect grace -> do not draw yet; the
   1-second sweep retries after the verdict / reconnect deadline;
2. both players online and idle -> draw with no rating change.

Disconnects are settled by `sweepDisconnectedMatches` on the same 1-second
sweep. It locks the Match row in a serializable transaction:

1. both reconnect deadlines expired -> double abandon, no winner;
2. exactly one deadline expired -> that player forfeits to the online opponent;
3. a reconnect (or any presence write) commits first -> settlement does nothing.

The deadline is stored on `MatchPlayer.disconnectGraceAt`; `disconnectedAt`
records when the player went offline. `disconnectedAt` is set only when the
user's **last** live Socket.IO connection leaves an ACTIVE match, so a reload,
route change or another open tab is not a disconnect. Every presence write
clears both fields under the Match row lock: `GET /battle/state`,
`GET /battle/matches/:id`, `POST /battle/activity`, Ready, and a submission.
A submission is also blocked from settlement while `pendingAttempts > 0`, so a
verdict that is still in the judge cannot be pre-empted by a forfeit.

The browser keeps presence with two independent signals: a long-lived
Socket.IO connection opened on every authenticated page, and an HTTP heartbeat
inside a Web Worker. The Worker is used because background tabs throttle
main-thread `setInterval` to roughly once per minute; a constructor failure
falls back to a normal timer. An immediate REST heartbeat also runs on mount.

After a process restart no player has a socket. `restartDisconnectGrace` moves
every ACTIVE player's deadline to `now + grace` during `attachBattleSocket`
startup, so a pre-restart deadline cannot become an instant forfeit. The first
socket connection or Worker heartbeat then clears the mark immediately.

## API surface

- `GET /battle/rating/me` keeps `points/wins/losses/draws` and adds
  `matchesPlayed/winStreak/bestStreak/abandons`, `rank`/`league`, and a
  `season` object with the same shape.
- `GET /battle/leaderboard` returns `{ season, items }`.
- `POST /battle/activity` records presence for the authenticated account and
  returns `{ active }`; it clears a pending disconnect on that account's ACTIVE
  match, if any. The browser calls it on every authenticated page (including
  after reload) and repeats it from a Web Worker, so navigating away from Arena
  or a throttled background tab is not treated as a disconnect.
- `POST /battle/matches/:matchId/forfeit` cancels a PENDING lobby or settles an
  ACTIVE match explicitly. Response: `{ match, cancelled }`.
- Match payloads expose `lobbyDeadline`, `endReason`, and per-player
  `disconnected`, `disconnectGraceAt` and `disconnectGraceSeconds`; the private
  problem id stays hidden while PENDING. Arena renders the server deadline as a
  live countdown for the opponent.

## Schema / migration notes

The migration `20261208160000_rating_seasons` is additive and ordered after the
ready-lobby migration. It adds `Match.endReason`, `MatchPlayer.matchesBefore`,
`MatchPlayer.streakBefore`, `MatchPlayer.disconnectedAt`, the four `Rating`
aggregate counters and the `Season`/`SeasonRating` tables. It does not drop or
rewrite existing tables. `Rating.matchesPlayed` is backfilled as
`wins + losses + draws`. Existing users start the current season at 1000 on
their first ranked settlement.

The follow-up migration `20261208170000_match_player_last_active` adds the
legacy nullable `MatchPlayer.lastActiveAt` column. It is kept for additive
compatibility; disconnect settlement no longer reads it.

`20261208190000_match_player_disconnect_grace` adds the nullable
`MatchPlayer.disconnectGraceAt` deadline and its index. It backfills players who
are already marked disconnected in ACTIVE matches with `NOW() + 60 seconds`, so
deployment grants one fresh window instead of an immediate forfeit. Both
migrations are in the `scripts/verify_schema_recreation.py` allowlist.

## Known limitations

- Season rollover is time-based only; there is no archival job and no reward
  payout for finishing a season.
- The provisional window is per player (`matchesPlayed < 10`), so a provisional
  player and an established player can trade asymmetric stakes; this is
  intentional but not zero-sum.
- The streak bonus makes ranked slightly inflationary over time.
- `disconnectedAt` is per player, not per browser tab. Another open tab keeps
  the player online because only the last local socket starts the grace.
- A restart re-arms the grace for every ACTIVE player. In a multi-instance
  deployment the other instances re-arm their own players too; clients clear it
  again through the presence socket or the next Worker heartbeat.
- Socket event delivery during a server outage is best-effort; on failure the
  client reconnects and the REST state read is authoritative.
- Integration suites that need real PostgreSQL/Docker are separate from the
  unit suite and are not executed by `node --test tests/*.test.js`.
