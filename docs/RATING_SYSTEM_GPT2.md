# Ranked rating system (GPT 2)

Status: implemented on top of GPT 3's match rules (`docs/contracts.md`).
Implementation lives in `services/learning-backend/src/battle/{rating,ranks,service}.js`;
the additive migration is `prisma/migrations/20261208160000_rating_seasons`.

## Rules

| Rule | Implementation |
| --- | --- |
| Match rules | Owned by `rules.js`: 30-minute limit, 3 submissions per player, winner = fastest accepted, draw when both fail or time expires. Rating code reads these values and does not define its own TTL. |
| Provisional rating | First 10 ranked matches use `K = 64`; afterwards `K = 32` (`kFactorFor`). Stats come from the `MatchPlayer.matchesBefore` snapshot taken when the match starts. |
| Win-streak bonus | Starts on the third consecutive win: +2, +4, then capped at +6 (`streakBonus`). Only the winner's gain is increased. |
| Large rating gap | Within 200 points the full stake applies; beyond that the multiplier falls linearly and floors at 0.5 at 1200 points (`gapDamping`). Both sides are damped symmetrically. |
| Draw | Draws and time-expiry draws keep both rating totals unchanged; only `draws` and `matchesPlayed` increase and `ratingDelta` is recorded as `0`. |
| AFK / rage quit | Explicit forfeit uses `POST /battle/matches/:id/forfeit`; the quitter loses 1.5x the normal stake (minimum 10) and gets an `abandons` increment while the opponent wins normally. At the 30-minute limit, AFK means **zero submissions AND a disconnected socket** (`MatchPlayer.disconnectedAt`). Both AFK -> fixed -10 each; exactly one AFK -> AFK forfeit to the connected opponent. |
| Lobby cancel | A PENDING ready lobby that expires or is abandoned becomes CANCELLED and never changes rating. |
| Season | UTC quarters (`2026-Q4`). Overall `Rating` stays all-time; `SeasonRating` starts at 1000 and is written only by ranked settlement. |
| Leagues | Bronze 0-1099, Silver 1100-1249, Gold 1250-1399, Platinum 1400-1549, Diamond 1550-1699, Master 1700-1849, Grandmaster 1850+. |
| Leaderboard | `GET /battle/leaderboard` defaults to the current `SeasonRating`; `?season=all` reads the all-time `Rating`. Only ranked settlement writes either table. |

Edge cases: rating cannot go below 0 (`Math.max(-row.points, delta)`); a
decisive Elo result never moves less than 1 point.

## Match expiry and disconnect tracking

`startedAt` is set only when both players press Ready; the 30-minute clock comes
from `MATCH_RULES.timeLimitMinutes`. `sweepExpiredMatches` releases stale
in-flight attempt markers and settles active matches whose limit has passed:

1. both players AFK -> double abandon, no winner;
2. exactly one AFK -> AFK forfeit for that player;
3. otherwise -> draw with no rating change.

`disconnectedAt` is written by the Socket.IO layer when the player's **last**
socket disconnects during an ACTIVE match and cleared when a socket reconnects.
Zero submissions alone is not AFK: a connected player with no submissions is
part of a normal draw. `CANCELLED` lobbies are never settled by this sweep.

## API surface

- `GET /battle/rating/me` keeps `points/wins/losses/draws` and adds
  `matchesPlayed/winStreak/bestStreak/abandons`, `rank`/`league`, and a
  `season` object with the same shape.
- `GET /battle/leaderboard` returns `{ season, items }`.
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

## Known limitations

- Season rollover is time-based only; there is no archival job and no reward
  payout for finishing a season.
- The provisional window is per player (`matchesPlayed < 10`), so a provisional
  player and an established player can trade asymmetric stakes; this is
  intentional but not zero-sum.
- The streak bonus makes ranked slightly inflationary over time.
- `disconnectedAt` is per player, not per browser tab; a backgrounded tab with
  a live socket is treated as connected.
- Integration suites that need real PostgreSQL/Docker are separate from the
  unit suite and are not executed by `node --test tests/*.test.js`.
