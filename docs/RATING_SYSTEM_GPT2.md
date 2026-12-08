# Ranked rating system (GPT 2)

Status: implemented on top of GPT 3's match rules (`docs/contracts.md`).
Implementation lives in `services/learning-backend/src/battle/{rating,ranks,service}.js`;
the additive migrations are `prisma/migrations/20261208160000_rating_seasons` and
`prisma/migrations/20261208170000_match_player_last_active`.

## Rules

| Rule | Implementation |
| --- | --- |
| Match rules | Owned by `rules.js`: 30-minute limit, 3 submissions per player, winner = fastest accepted, draw when both fail or time expires. Rating code reads these values and does not define its own TTL. |
| Provisional rating | First 10 ranked matches use `K = 64`; afterwards `K = 32` (`kFactorFor`). Stats come from the `MatchPlayer.matchesBefore` snapshot taken when the match starts. |
| Win-streak bonus | Starts on the third consecutive win: +2, +4, then capped at +6 (`streakBonus`). Only the winner's gain is increased. |
| Large rating gap | Within 200 points the full stake applies; beyond that the multiplier falls linearly and floors at 0.5 at 1200 points (`gapDamping`). Both sides are damped symmetrically. |
| Draw | Draws and time-expiry draws keep both rating totals unchanged; only `draws` and `matchesPlayed` increase and `ratingDelta` is recorded as `0`. |
| AFK / rage quit | Explicit forfeit uses `POST /battle/matches/:id/forfeit`; the quitter loses 1.5x the normal stake (minimum 10) and gets an `abandons` increment while the opponent wins normally. At the 30-minute limit, AFK means **zero submissions AND no recorded activity for 10 minutes** (`MatchPlayer.lastActiveAt`, `BATTLE_AFK_INACTIVITY_MINUTES`). Both AFK -> fixed -10 each; exactly one AFK -> AFK forfeit to the active opponent. `disconnectedAt` is only the live UI badge and never decides AFK. |
| Lobby cancel | A PENDING ready lobby that expires or is abandoned becomes CANCELLED and never changes rating. |
| Season | UTC quarters (`2026-Q4`). Overall `Rating` stays all-time; `SeasonRating` starts at 1000 and is written only by ranked settlement. |
| Leagues | Bronze 0-1099, Silver 1100-1249, Gold 1250-1399, Platinum 1400-1549, Diamond 1550-1699, Master 1700-1849, Grandmaster 1850+. |
| Leaderboard | `GET /battle/leaderboard` defaults to the current `SeasonRating`; `?season=all` reads the all-time `Rating`. Only ranked settlement writes either table. |

Edge cases: rating cannot go below 0 (`Math.max(-row.points, delta)`); a
decisive Elo result never moves less than 1 point.

## Match expiry and activity tracking

`startedAt` is set only when both players press Ready; the 30-minute clock comes
from `MATCH_RULES.timeLimitMinutes`. `sweepExpiredMatches` releases stale
in-flight attempt markers and settles active matches whose limit has passed:

1. both players AFK -> double abandon, no winner;
2. exactly one AFK -> AFK forfeit for that player;
3. otherwise -> draw with no rating change.

A player is AFK only when they have **zero submissions** and their
`lastActiveAt` is older than `AFK_INACTIVITY_MS` (default 10 minutes,
`BATTLE_AFK_INACTIVITY_MINUTES`). Activity is written by match/state reads
(`GET /battle/state`, `GET /battle/matches/:id`), the authenticated
`POST /battle/activity` heartbeat, the first Socket.IO connection, the Ready
press and a submission. It is an inactivity rule, not a socket-lifetime rule:
a page reload, a short trip to another page or a reconnected browser keeps the
player active. Zero submissions alone is not AFK while the player is still
active; that match is a normal draw. `CANCELLED` lobbies are never settled by
this sweep.

`disconnectedAt` is still written by the Socket.IO layer when the player's
**last** socket disconnects and cleared by any recorded activity. It only drives
the live "Disconnected" badge; it never decides AFK. A player who presses Ready
and leaves before the match becomes ACTIVE has no socket disconnect event, but
their old Ready timestamp still makes them AFK after the inactivity window.

## API surface

- `GET /battle/rating/me` keeps `points/wins/losses/draws` and adds
  `matchesPlayed/winStreak/bestStreak/abandons`, `rank`/`league`, and a
  `season` object with the same shape.
- `GET /battle/leaderboard` returns `{ season, items }`.
- `POST /battle/activity` records presence for the authenticated account and
  returns `{ active }`; it touches only that account's ACTIVE match, if any.
  The browser calls it on every authenticated page (including after reload), so
  navigating away from Arena is not treated as AFK.
- `POST /battle/matches/:matchId/forfeit` cancels a PENDING lobby or settles an
  ACTIVE match explicitly. Response: `{ match, cancelled }`.
- Match payloads expose `lobbyDeadline`, `endReason`, and per-player
  `disconnected`; the private problem id stays hidden while PENDING.

## Schema / migration notes

The migration `20261208160000_rating_seasons` is additive and ordered after the
ready-lobby migration. It adds `Match.endReason`, `MatchPlayer.matchesBefore`,
`MatchPlayer.streakBefore`, `MatchPlayer.disconnectedAt`, the four `Rating`
aggregate counters and the `Season`/`SeasonRating` tables. It does not drop or
rewrite existing tables. `Rating.matchesPlayed` is backfilled as
`wins + losses + draws`. Existing users start the current season at 1000 on
their first ranked settlement.

The follow-up migration `20261208170000_match_player_last_active` adds the
nullable `MatchPlayer.lastActiveAt` column. It backfills players in currently
ACTIVE matches with `NOW()` so deployment does not create a false AFK from a
pre-migration `NULL`; every later state read or heartbeat refreshes it. The
migration is in the `scripts/verify_schema_recreation.py` allowlist.

## Known limitations

- Season rollover is time-based only; there is no archival job and no reward
  payout for finishing a season.
- The provisional window is per player (`matchesPlayed < 10`), so a provisional
  player and an established player can trade asymmetric stakes; this is
  intentional but not zero-sum.
- The streak bonus makes ranked slightly inflationary over time.
- `disconnectedAt` is per player, not per browser tab and only a UI badge.
  AFK is per player too: activity from any authenticated page or tab counts.
- The global heartbeat is best-effort. If it cannot reach the server, state
  reads in Arena still record activity, and the 10-minute window avoids a
  single dropped request causing a false forfeit.
- Integration suites that need real PostgreSQL/Docker are separate from the
  unit suite and are not executed by `node --test tests/*.test.js`.
