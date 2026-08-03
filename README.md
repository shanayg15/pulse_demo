# Pulse

**The concert memory your body wrote.**

[![Web](https://img.shields.io/badge/Web-React%20%2B%20Vite-61DAFB)](apps/web)
[![Backend](https://img.shields.io/badge/Backend-Convex-EE342F)](convex)
[![AI](https://img.shields.io/badge/AI-OpenAI-412991)](convex/ai.ts)
[![Firmware](https://img.shields.io/badge/Firmware-ESP32-E7352C)](firmware/pulse_band)
[![Language](https://img.shields.io/badge/Language-TypeScript-3178C6)](package.json)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Pulse measures how people physically respond to a live set, second by second. An ESP32 wristband or a phone captures movement and stage light, Convex aligns those signals with the show timeline, and OpenAI turns the resulting dataset into a personal concert recap for fans and crowd-response intelligence for artists.

![Pulse ESP32 wristband prototype](docs/assets/pulse-band-prototype.jpg)

---

## Why Pulse

Streaming platforms know the exact second someone skips, replays, or saves a song. Live music still relies on ticket sales, merch, applause, and what an artist can see past the stage lights.

Pulse adds the missing measurement layer: synchronized body movement, lighting, and setlist context. It can identify the moment a fan peaked, rank the songs that moved them most, and show an artist which songs and production cues created measurable crowd lift.

One dataset powers two products:

- **Fan recap:** a Fitbit-style record of the night with peak moments, movement traces, jumps, song rankings, and shareable AI-generated highlights.
- **Artist analytics:** a 3D crowd-response map, song-by-song performance rankings, lighting-cue impact, and concise recommendations for improving the live set.

---

## How It Works

1. **Capture:** the ESP32 samples an MPU6050 motion sensor and photoresistor at 50 Hz. The phone-only path uses DeviceMotion and the rear camera as a light meter.
2. **Compress:** each device reduces a one-second window to five comparable signals: body intensity, arm-swing speed, jumps, sway, and light.
3. **Ingest:** packets stream over authenticated HTTP to Convex. The firmware buffers up to two minutes locally and retries without dropping data.
4. **Align:** Pulse maps every reading to a timestamp inside the imported setlist. JamBase supplies authoritative event metadata; venue timecode, microphone matching, or an operator override can establish song boundaries.
5. **Reason:** OpenAI structured outputs analyze the aligned motion and lighting timeline, with deterministic fallbacks when an AI call is unavailable.
6. **Deliver:** fans receive a recap of their night while artists receive aggregate crowd-response analytics from the same underlying signal.

---

## Architecture

```mermaid
flowchart LR
    subgraph CAPTURE["Capture layer"]
        BAND["ESP32 wristband<br/>MPU6050 + photoresistor"]
        PHONE["Phone-only capture<br/>DeviceMotion + camera"]
    end

    BAND -->|"1 Hz packet over Wi-Fi"| INGEST
    BAND -.->|"USB serial fallback"| BRIDGE[Serial bridge]
    BRIDGE --> INGEST
    PHONE -->|"1 Hz packet over HTTPS"| INGEST

    subgraph BACKEND["Convex backend"]
        INGEST["Authenticated ingest"] --> STORE["Sessions + sensor timeline"]
        SETLIST["Setlist + JamBase event metadata"] --> ALIGN["Song alignment"]
        STORE --> ALIGN
        ALIGN --> ANALYTICS["Fan + crowd analytics"]
    end

    ANALYTICS --> OPENAI["OpenAI structured reasoning"]
    OPENAI --> RECAP["Fan recap"]
    OPENAI --> ARTIST["Artist analytics + 3D crowd map"]
    ANALYTICS -.->|"deterministic fallback"| RECAP
    ANALYTICS -.->|"deterministic fallback"| ARTIST
```

The hardware and phone paths intentionally produce the same versioned packet contract. Everything downstream of ingestion is source-agnostic, so a festival can start with phones and graduate to dedicated wristbands without rebuilding the analytics product.

---

## System Components

| Component | Responsibility | Technology |
|---|---|---|
| Fan experience | Personal peak, timeline, song ranking, share card | React, Vite, Recharts |
| Artist analytics | 3D crowd map, cue lift, song-level response, findings | React, Canvas, TypeScript |
| Live console | Phone/ESP32 selection, capture controls, device health, song alignment | React + Convex realtime queries |
| Backend | Realtime sessions, readings, aggregation, show state, HTTP ingest | Convex |
| AI layer | Structured fan recaps, set analysis, and transcription-assisted matching | OpenAI API |
| Event metadata | Show identity and venue metadata | JamBase API |
| Wristband | Motion, jumps, sway, swing, and ambient stage light | ESP32, MPU6050, LDR, OLED, RGB LED |
| Phone capture | Hardware-free motion and light capture | DeviceMotion, MediaDevices, Canvas |
| Transport | Authenticated batches with retry and USB fallback | HTTP POST + serial bridge |

---

## Hardware Prototype

The wristband is an engineering prototype built to prove that the signal can be captured independently of a phone.

| Part | Purpose |
|---|---|
| ESP32 | Sampling, feature extraction, buffering, and Wi-Fi transport |
| MPU6050 | Three-axis accelerometer and gyroscope for motion features |
| Photoresistor | Independent stage-light channel |
| SSD1306 OLED | Live body, jump, and light telemetry |
| RGB LED | Boot, streaming, buffering, and peak feedback |

Firmware samples at 50 Hz without blocking delays, calibrates the IMU at boot, emits one compact packet per second, retries failed uploads from a 120-packet ring buffer, and mirrors every packet to serial for a no-Wi-Fi fallback. See [firmware/README.md](firmware/README.md) for wiring, flashing, commands, and acceptance tests.

### Packet contract

```json
{
  "v": 1,
  "device_id": "band-01",
  "source": "band",
  "session_key": "OSL-DEMO",
  "seq": 42,
  "uptime_ms": 42000,
  "energy": 0.73,
  "swing": 186.4,
  "jumps": 2,
  "sway": 0.21,
  "light": 0.68,
  "light_raw": 2784
}
```

---

## Repository Structure

```text
apps/web/                 React + Vite product UI
  src/routes/             Recap, analytics, live, control, join, and pitch deck
  src/components/         Traces, 3D crowd scene, transport, tables, and share cards
convex/                   Schema, ingest, sessions, analytics, AI, and JamBase functions
firmware/pulse_band/      ESP32 sensing and transport firmware
packages/contract/        Shared versioned packet schema and signal derivation
scripts/                  Seed, simulation, import, bridge, prewarm, and smoke tests
data/                     Reference setlist data
docs/                     Demo, local setup, integration, and firmware handoff guides
```

---

## Quick Start

### Prerequisites

- Node.js 22.12 or newer
- npm
- A Convex account, or the anonymous local Convex backend
- Optional: OpenAI and JamBase API keys
- Optional hardware: ESP32, MPU6050, photoresistor, SSD1306 OLED, and RGB LED

### 1. Install and configure

```bash
git clone https://github.com/shanayg15/pulse_demo.git
cd pulse_demo
npm install
cp .env.example .env.local
```

For an account-free local backend, follow [docs/LOCAL_DEV.md](docs/LOCAL_DEV.md). The minimal local configuration is:

```dotenv
VITE_CONVEX_URL=http://127.0.0.1:3210
PULSE_INGEST_URL=http://127.0.0.1:3211/ingest
PULSE_INGEST_KEY=osl3-local001
VITE_PULSE_INGEST_URL=http://127.0.0.1:3211/ingest
VITE_PULSE_INGEST_KEY=osl3-local001
VITE_DEFAULT_SHOW=phoenix-lands-stage-2026
VITE_DEFAULT_SESSION=OSL-DEMO
```

The ingest key is validated inside Convex, so set it on the deployment as well:

```bash
CONVEX_AGENT_MODE=anonymous npx convex env set PULSE_INGEST_KEY osl3-local001
```

### 2. Start, seed, and verify

```bash
CONVEX_AGENT_MODE=anonymous npm run dev
npm run seed
npm run smoke
```

Open the Vite URL and use these routes:

| Route | Purpose |
|---|---|
| `/` | Product landing and project overview |
| `/live` | Phone or ESP32 capture and recent runs |
| `/fan/OSL-DEMO` | Fan recap |
| `/artist/phoenix-lands-stage-2026` | Artist analytics and 3D crowd map |
| `/control` | Demo transport and device operations |
| `/pitchdeck` | In-app project presentation |

### 3. Add OpenAI and JamBase

Secrets stay in Convex and never enter the browser bundle:

```bash
npx convex env set OPENAI_API_KEY <key>
npx convex env set MODEL_RECAP <model>
npx convex env set MODEL_ANALYSIS <model>
npx convex env set MODEL_TRANSCRIBE <model>
npx convex env set JAMBASE_API_KEY <key>
```

Import the provided song timeline and enrich the show with JamBase event metadata:

```bash
npm run setlist:import
```

---

## Demo Modes

### Phone-only

Open `/live?mode=phone` on a phone over HTTPS, grant motion and camera access, press **Start**, move with the music, then press **Stop**. Pulse uploads one derived reading per second and adds the completed session to Recap and Analytics.

### ESP32 wristband

Copy `firmware/pulse_band/config.local.example.h` to `config.local.h`, set the hotspot credentials, point `INGEST_URL` to `http://<laptop-ip>:3211/ingest`, and use the same `PULSE_INGEST_KEY` as Convex. Flash the band, select `band-01` in `/live`, and press **Start**.

If venue Wi-Fi fails, connect the band over USB and run:

```bash
npm run bridge
```

For a hardware-free demonstration:

```bash
npm run sim:live
```

---

## Validation

Pulse includes focused checks for the ingest contract, live controls, phone capture, AI fallbacks, song alignment, and serial transport.

```bash
npm run build             # TypeScript + production web build
npm run typecheck         # Workspace type safety
npm run smoke             # Ingest, auth, sessions, traces, rankings, and cues
npm run demo:smoke        # Start, pause, resume, stop, and reset cycles
npm run phone:smoke       # Phone derivation, upload, finalization, and cleanup
npm run ai:smoke          # Structured AI output and deterministic fallback
npm run song:smoke        # Song-alignment behavior
npm run bridge:selftest   # Serial parser and packet forwarding
```

---

## Design Principles

- **One contract, two capture paths.** Phone and wristband data are comparable downstream.
- **Raw readings stay compact.** The device sends derived features, not continuous audio or video.
- **No silent packet loss.** Firmware buffers, retries, and exposes transport health.
- **AI is additive, not structural.** The product still renders useful recaps and analytics when model calls fail.
- **Honest demo data.** Simulated crowd sessions are labeled, and real device sessions remain distinguishable.
- **Secrets stay server-side.** OpenAI and JamBase credentials live in Convex environment variables.

---

## Documentation

| Document | Description |
|---|---|
| [docs/LOCAL_DEV.md](docs/LOCAL_DEV.md) | Account-free local Convex setup and networking |
| [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) | Full live demonstration sequence and failure routes |
| [docs/INTEGRATION_CHECKLIST.md](docs/INTEGRATION_CHECKLIST.md) | End-to-end software and hardware readiness checklist |
| [docs/FIRMWARE_HANDOFF.md](docs/FIRMWARE_HANDOFF.md) | Frozen hardware contract and acceptance tests |
| [firmware/README.md](firmware/README.md) | Firmware build, flash, wiring, commands, and implementation details |

---

## License

[MIT](LICENSE)
