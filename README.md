# Pulse
Pulse turns live motion and stage-light readings into fan recaps and artist set intelligence.

## Run locally
1. Copy `.env.example` to `.env.local` and fill in Convex values.
2. Install dependencies with `npm install`.
3. Start Convex and the web app with `npm run dev`.
4. Seed the reference show with `npm run seed`.
5. Open the URL shown by Vite; `/control` drives the demo.

Run `npm run smoke` after every change and `npm run sim:live` without hardware.
Run `npm run bridge` for the USB serial fallback.
Run `npm run setlist:import` to import the provided song list and link the show to JamBase event metadata when `JAMBASE_API_KEY` is configured in Convex. JamBase does not provide track-level setlists.
Production: `https://pulse-osl.vercel.app`; the printable QR is `/join-qr.svg`.
The frozen hardware contract, demo script, and event checklist are in `docs/`.
