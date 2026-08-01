# Pulse
Pulse turns live motion and stage-light readings into fan recaps and artist set intelligence.

## Run locally
1. Copy `.env.example` to `.env.local` and fill in Convex values.
2. Install dependencies with `npm install`.
3. Start Convex and the web app with `npm run dev`.
4. Seed the reference show with `npm run seed`.
5. Open the URL shown by Vite.

Use `npm run sim:live` for a one-device hardware fallback.
Run `npm run smoke` after each checkpoint.
The ingest endpoint is `<deployment>.convex.site/ingest`.
The web client uses `<deployment>.convex.cloud`.
See `docs/FIRMWARE_HANDOFF.md` for the frozen band contract.
