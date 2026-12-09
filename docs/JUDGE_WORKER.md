# Judge worker

Practice submissions, custom runs and lesson examples run user code in isolated
Docker containers. Vercel has no Docker, so the API there sends every judge job
to a **judge worker**: a small Node process on any host that has Docker.

```
browser ── Vercel API ──HTTPS + secret──▶ judge worker ──▶ Docker containers
                ▲                              │
                └──────── verdict ─────────────┘
```

- The API picks the worker when `JUDGE_URL` and `JUDGE_SECRET` are set. Without
  them it uses Docker on its own host, as before (local development, CI).
- A worker that cannot be reached is `JUDGE_UNAVAILABLE` (HTTP 503): nothing is
  stored and nothing is rewarded. A verdict is never invented.
- Hidden test cases travel from the API to the worker over TLS only and are
  never sent to browsers.

## Run the worker on a Linux server (Ubuntu example)

1. Install Docker and Node 22, create a user: `sudo useradd -m -G docker woc-judge`.
2. Get the code and dependencies (no Prisma needed here):

   ```bash
   sudo git clone https://github.com/NYerassyl/WorldOfCodes /opt/worldofcodes
   cd /opt/worldofcodes && sudo npm ci --omit=dev --ignore-scripts
   ```

3. Pull the judge images once (jobs never pull, so they start fast and offline):

   ```bash
   docker pull python:3.12-alpine && docker pull node:20-alpine \
     && docker pull eclipse-temurin:21-jdk-alpine && docker pull gcc:14.2.0 && docker pull postgres:17
   ```

4. Configuration: copy `deploy/judge-worker/judge-worker.env.example` to
   `/etc/worldofcodes/judge-worker.env` (mode 600) and set a long random
   `JUDGE_SECRET` (`openssl rand -base64 48`).
5. Service: copy `deploy/judge-worker/woc-judge-worker.service` to
   `/etc/systemd/system/`, then `sudo systemctl enable --now woc-judge-worker`.
6. HTTPS: install Caddy and use `deploy/judge-worker/Caddyfile` with your domain.
   Open only ports 80 and 443 in the firewall; the worker itself listens on
   127.0.0.1.
7. Check: `curl https://judge.example.com/health` returns `{"status":"ok","role":"judge-worker"}`.

## Point Vercel at it

```bash
vercel env add JUDGE_URL production      # https://judge.example.com
vercel env add JUDGE_SECRET production   # the same secret as on the worker
vercel deploy --prod
```

Rotate the secret by changing it on both sides (the old one stops working at once).

## What the worker checks

Every request needs `Authorization: Bearer <JUDGE_SECRET>` (compared in constant
time). The job is then validated: known fields only, language from the allow
list, source up to 20,000 characters, at most 40 cases. The worker has its own
queue (`JUDGE_CONCURRENCY`, `JUDGE_QUEUE_LIMIT`); when full it answers
`JUDGE_BUSY` and the API passes that on. The containers use the same flags as
before: no network, read-only root, dropped capabilities, memory/CPU/process
limits, killed on timeout.

## Limits to know

- One worker is one machine: size `JUDGE_CONCURRENCY` to its RAM and CPUs. A
  second worker needs a load balancer in front; the API takes a single URL.
- The worker trusts anyone with the secret. Keep it in Vercel and on the server only.
