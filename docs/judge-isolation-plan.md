# Judge isolation plan (proposal — not implemented)

Today the API process in `services/learning-backend` runs `docker run` itself
(`src/problems/*Judge.js`). The sandbox flags are strong
(`--network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges
--pids-limit --memory/--memory-swap --cpus --user=65534 --ulimit=nofile`), but
the judge still lives on the API machine: a container escape or a Docker daemon
bug has the blast radius of the API host, and judge load competes with API
latency. This document proposes moving the judge to a separate machine. It is a
plan only; nothing here is deployed.

## Target architecture

```
API (Express) ──enqueue──▶ job queue ◀──lease── Judge worker (separate host)
     ▲                        (Postgres)                 │
     └────────── verdict ◀── callback / poll ────────────┘
```

- The API stops calling Docker. It writes a judge job and waits for a verdict.
- The judge worker runs on its own machine(s), pulls a job with a lease, runs
  the existing isolated container, and reports a verdict.
- The queue can start as a Postgres table (`judge_job`) to avoid new
  infrastructure: `id, problem_id, language, source_code, user_id, match_id,
  status, attempts, lease_owner, lease_until, verdict, created_at`.
- Verdict delivery: the worker writes `status/passedCases/totalCases` back to
  the row; the API polls it with a deadline, or exposes an internal callback
  protected by a shared secret/mTLS. Polling keeps the API stateless.

## Split of responsibilities

- API: authentication, attempt reservation, reward/rating transactions, and
  verdict storage. It never executes user code and never sees judge Docker.
- Worker: fetch hidden test cases directly from the database by `problem_id`
  (never send hidden tests through the queue or to the browser), execute them,
  return only counts and a verdict. Do not log source code.
- The `MEMORY_LIMIT`/`OUTPUT_LIMIT` audit log moves with the worker; it still
  records user id, problem id and limit, never the code.

## Worker host hardening

- Dedicated host or VM/pod with **no** application secrets: no `DATABASE_URL`
  beyond a read-only judge role, no JWT secret, no payment keys. Worker
  credentials are scoped to reading problem cases and writing job results.
- Rootless Docker/Podman, or a stronger runtime (gVisor / Firecracker) so a
  kernel escape does not yield the host. Keep the existing per-container flags.
- seccomp and AppArmor profiles, cgroup v2 memory/CPU/pids limits, read-only
  root filesystem, and a per-host concurrent-job cap so one player cannot
  saturate the machine.
- Egress rules: the judge host may reach the database only; containers keep
  `--network=none`. No inbound access except from the API/queue.
- Ephemeral disk for the working directory. Containers are not started with
  `--rm` (their OOM flag must survive for `docker inspect`), so every judge
  container carries the `woc.judge=1` label and
  `sweepStaleJudgeContainers()` removes labeled containers whose `CreatedAt` is
  older than 10 minutes on the first judge call of each process. The label
  matters: a name filter would also match unrelated containers such as a
  `woc-pg` database. Limitation: containers left running by a crashed API
  process keep running until that process (or the worker host) restarts and
  sweeps them.

## Failure semantics (must stay identical)

- Genuine infrastructure failure (queue down, worker down, missing image,
  Docker daemon unavailable, lease expiry with no verdict) returns
  `JUDGE_UNAVAILABLE` and does **not** consume an attempt.
- A verdict produced from the user's code (`ACCEPTED`, `WRONG_ANSWER`,
  `RUNTIME_ERROR`, `TIME_LIMIT`, and internally `MEMORY_LIMIT`/`OUTPUT_LIMIT`
  stored as `RUNTIME_ERROR` until the Prisma enum is extended) always consumes
  an attempt, including when the worker reports it late.
- A worker that dies mid-job must not be treated as the player's fault: the job
  is retried with a new lease before the API returns an outage, and the attempt
  is released only for the final infra outcome.

## Migration phases

1. Add `judge_job` and a `judgeWorker` interface behind the current
   `judgeLearning` dispatcher. No behavior change; unit tests use the mock.
2. Stand up one worker host for Python only and route Python jobs there;
   compare verdicts with the in-process judge on shadow traffic.
3. Move JavaScript, Java, C++ and SQL. Remove Docker from the API image/host.
4. Add metrics: queue latency, per-language saturation, limit-violation rate,
   and an alert when `JUDGE_UNAVAILABLE` exceeds a threshold.

## Open questions for review (GPT 1 / GPT 2 / GPT 3)

- Queue storage: Postgres table vs. Redis. Postgres avoids new infrastructure
  and keeps transactional attempt accounting in one place.
- Whether the worker may read hidden tests directly or receive them in the
  job payload. Reading directly keeps hidden data out of the queue and logs.
- Enum extension for `MEMORY_LIMIT`/`OUTPUT_LIMIT` (today they are normalized
  to `RUNTIME_ERROR`), which needs a Prisma migration owned by GPT 2.
