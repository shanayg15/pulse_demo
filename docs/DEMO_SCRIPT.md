# Pulse — Two-Minute Demo

## Before you start

- Open `/live` in attract mode.
- Open `/control` on a phone or second window. Confirm `band-01` is online at about 1 packet/second.
- Put the band on a teammate and leave it streaming but unarmed.
- Open the fan, artist, and join pages in adjacent tabs.
- Say the compression plainly: “We’re running the set at sixty times speed so it fits in the demo — the sensors are real-time, the setlist clock is sped up.”

## 0:00 — Live signal

> This is a wristband reading someone’s body right now. Not a heart rate — how hard they’re actually moving, plus how much light is hitting them. Two signals, one second at a time.

Press **START**. Have the wearer raise their arm so the number climbs, then cover the photoresistor so the amber channel drops. If a judge is close, hand them the band.

## 0:20 — Fan recap

Switch to `/fan/<session-key>`.

> That’s what it looks like live. This is what a fan gets after the set. Not a rating they filled out — this is read off of them. Their peak was 9:47 PM, second chorus. And the reason it was their peak is on the same chart: the lights cut to black for two seconds, they went still, and then both spiked together.

Point at the mirrored trace: pink is the body and amber is the show. Click a song row so the trace scrubs to it.

## 0:40 — Song alignment, only if the room is quiet

> One thing we skipped: how does it know what song is playing? Play something.

Play a verified vocal section from a separate device. If detection misses, tap the correct song on `/control` and keep moving.

> At a real venue you’d take timecode off the lighting desk, which already exists. This is the fallback for stages that don’t run it.

Bench picks: **not yet verified**. Run `npm run detect:bench -- --manifest <file>` with three on-list vocal clips and one off-list clip, then record the three winning track offsets here before the event.

## 0:50 — Artist intelligence

Switch to `/artist/phoenix-lands-stage-2026`.

> Same picture, one body versus twelve thousand. This is the artist side. Which songs landed, ranked by bodies rather than by streams. And this is the part production has never had: your blackout produced the biggest response of the night, plus 0.31. Your strobe in song four produced nothing, because it ran over the verse instead of the hook.

Point to the cue list and the negative finding. If asked about the data, say that the setlist is JamBase-compatible and the seeded crowd is clearly marked sample data.

## 1:20 — Phone-only path

Hand a judge a phone with `/join` open.

> The band is the best version of this. But the prize here ships inside the Outside Lands app, so the whole thing has to work with nothing but a phone in a pocket. Tap that, wave it around.

Their session should appear in the live real-session count behind you.

## 1:40 — Stop and generate

Press **STOP** on `/control`.

> That’s the capture. Recap’s generating now.

Wait for the AI chip to move from `generating…` to `ready`, then open the just-recorded fan session. If OpenAI is unavailable, the same page finishes with the deterministic recap.

## 1:45 — Close

> Setlists come from JamBase. Backend is Convex. The recap and the set analysis are OpenAI structured outputs over the aligned timeline, and it was built in Codex today. The band is the best version. The phone version ships Friday.

If there is one spare beat:

> Artists and festivals pay for crowd-response analytics — it’s the only measurement of a live set that isn’t a proxy — and the fan recap is how we get the sensors onto wrists for free.

## Failure routes

- Band Wi-Fi fails: `npm run bridge` over USB serial.
- Band fails: `npm run sim:live`.
- OpenAI fails: deterministic recap and analysis render automatically.
- Motion permission fails: use the recorded-night link on `/join`.
- Mic detection fails: operator song tap holds for 60 seconds.
- Control state looks wrong: **STOP**, then **START** fresh.
