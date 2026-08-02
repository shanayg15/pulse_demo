# Local backend without a Convex account

For firmware testing you do not need the cloud deployment. Convex can run a local backend
anonymously — no login, no project, no network dependency beyond the first binary download.

`.env.local` is gitignored, so redo these steps on every machine.

## 1. Install

```bash
npm install
```

If npm reports pending install scripts, approve them (Vite needs esbuild's postinstall):

```bash
npm approve-scripts esbuild fsevents
```

## 2. Start the local deployment

```bash
CONVEX_AGENT_MODE=anonymous npx convex dev --once
```

This downloads the backend binary and writes `CONVEX_DEPLOYMENT`, `CONVEX_URL` (`:3210`) and
`CONVEX_SITE_URL` (`:3211`) into `.env.local`.

## 3. Fill in the rest of `.env.local`

```bash
VITE_CONVEX_URL=http://127.0.0.1:3210
PULSE_INGEST_URL=http://127.0.0.1:3211/ingest
PULSE_INGEST_KEY=osl3-local001
VITE_PULSE_INGEST_URL=http://127.0.0.1:3211/ingest
VITE_PULSE_INGEST_KEY=osl3-local001

VITE_DEMO_SAFE=1
VITE_DEFAULT_SHOW=phoenix-lands-stage-2026
VITE_DEFAULT_SESSION=OSL-DEMO
```

The ingest key is checked server-side, so set it on the deployment too:

```bash
CONVEX_AGENT_MODE=anonymous npx convex env set PULSE_INGEST_KEY osl3-local001
```

## 4. Run, seed, verify

```bash
CONVEX_AGENT_MODE=anonymous npx convex dev
```

```bash
npm run seed && npm run smoke
```

Expect `Smoke passed` (7/7). Web UI:

```bash
npm -w apps/web run dev -- --host
```

## Notes

- The local backend throttles writes at 4 MiB/s and the seed exceeds it in one burst;
  `scripts/seed.mjs` retries on `TooManyWrites`. Harmless against a cloud deployment.
- The backend binds all interfaces, so a band on the same network can POST straight to
  `http://<laptop-lan-ip>:3211/ingest` (`ipconfig getifaddr en0` on macOS). Check first:
  ```bash
  curl -s http://$(ipconfig getifaddr en0):3211/health
  ```
- No account means no dashboard. Inspect data with `npx convex run` / the `scripts/*.mjs` smokes.
- `npm run dev` (the concurrently script) also works once `.env.local` exists; prefix it with
  `CONVEX_AGENT_MODE=anonymous`.
