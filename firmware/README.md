# Pulse band firmware

ESP32 + MPU6050 + photoresistor + SSD1306 OLED + RGB LED.
Implements contract v1 exactly as frozen in [`docs/FIRMWARE_HANDOFF.md`](../docs/FIRMWARE_HANDOFF.md).

```
firmware/pulse_band/
  pulse_band.ino   sampling, five numbers, packet, transport, OLED, LED, serial commands
  config.h         checked-in hardware defaults and safe placeholders
  config.local.example.h  copy to config.local.h for WiFi and ingest secrets
```

## Libraries

Arduino IDE → Library Manager, or `arduino-cli lib install`:

```
Adafruit MPU6050
Adafruit Unified Sensor
Adafruit BusIO
Adafruit SSD1306
Adafruit GFX Library
```

`WiFi.h` / `HTTPClient.h` / `WiFiClientSecure.h` ship with the ESP32 core. **Do not install
ArduinoWebsockets** — transport is HTTP POST. ArduinoJson is not used; the packet is one `snprintf`.

Board: **ESP32 Dev Module**, 115200 baud monitor.

## Build with arduino-cli

```bash
brew install arduino-cli && arduino-cli core update-index && arduino-cli core install esp32:esp32
```

```bash
arduino-cli compile --fqbn esp32:esp32:esp32 firmware/pulse_band
```

```bash
arduino-cli upload --fqbn esp32:esp32:esp32 -p /dev/cu.usbserial-0001 firmware/pulse_band && arduino-cli monitor -p /dev/cu.usbserial-0001 -c baudrate=115200
```

The LEDC PWM API differs between ESP32 core 2.x and 3.x; the sketch picks the right one at
compile time via `ESP_ARDUINO_VERSION_MAJOR`, so either core works.

## Point the band at the local backend

The local Convex backend listens on all interfaces, so the band can POST to the laptop directly.

1. Start the backend: `npm run dev` (or `CONVEX_AGENT_MODE=anonymous npx convex dev`).
2. Get the laptop's LAN IP: `ipconfig getifaddr en0`.
3. Create the local-only configuration file:
   ```c
   cp firmware/pulse_band/config.local.example.h firmware/pulse_band/config.local.h
   ```
4. In `config.local.h`:
   ```c
   #define WIFI_SSID "<phone-hotspot-name>"
   #define WIFI_PASS "<phone-hotspot-password>"
   #define INGEST_URL "http://<laptop-ip>:3211/ingest"
   #define INGEST_KEY "osl3-local001"      // must match PULSE_INGEST_KEY in .env.local
   ```
5. Laptop and band must be on the same network — the phone hotspot, not venue WiFi.

Confirm the endpoint before debugging the band:

```bash
curl -s http://$(ipconfig getifaddr en0):3211/health
```

For the production deployment, use `https://<deployment>.convex.site/ingest`; the sketch switches
to `WiFiClientSecure` with `setInsecure()` automatically when the URL starts with `https://`.

### No-WiFi path (works today, no network setup)

Every packet is also printed to serial as `PULSE {...}`. With the band on USB:

```bash
npm run bridge
```

Test the parser without hardware:

```bash
printf 'PULSE {"v":1,"device_id":"band-01","source":"band","session_key":"OSL-DEMO","seq":1,"uptime_ms":1000,"energy":0.42,"swing":118.3,"jumps":2,"sway":0.08,"light":0.71,"light_raw":2934}\n' | npm run bridge -- --stdin
```

Debug output uses a `# ` prefix so the bridge ignores it. Never start a non-packet line with `PULSE `.

## Serial commands

| Command | Effect |
|---|---|
| `SELFTEST` | I2C scan, one raw IMU reading, raw ADC, OLED state, WiFi status/IP/RSSI, free heap, buffered packets |
| `CAL` | Redo the 2-second still calibration |
| `RATE` | Achieved sample rate over the last 5 s (expect ~50.0) |
| `KEY <session_key>` | Override `session_key` at runtime (4–12 chars) |
| `URL <url>` | Override the ingest URL at runtime |

## Implementation notes

- **Scheduler** — `micros()`, 20 000 µs period, no `delay()`. A slow POST is caught up, but if the
  loop falls more than 200 ms behind it resyncs instead of firing a burst of back-to-back samples.
- **Calibration** — 2 s still at boot; stores `gyroBias[3]` and the *measured* `gravityMag`
  (falls back to 9.81 only if the reading is implausible). OLED shows `HOLD STILL`.
- **energy** — `clamp(sqrt(mean(dev²)) / 1.5, 0, 1)` where `dev = |a|/gravityMag - 1`.
- **swing** — mean of the top 10 of 50 `|gyro - bias|` values, **raw deg/s**, not normalized.
- **jumps** — per window, `a_g > 1.8` with a 300 ms refractory held in a global `lastJumpMs` so it
  carries across window boundaries. Clamped to the contract max of 20.
- **sway** — single-pole IIR (`α = 0.11` at 50 Hz), variance over the window / 0.35, clamped.
- **light** — window mean of `analogRead(34)` sent as `light_raw`; rolling 60-second min/max
  normalizes it, and a span under 200 counts pins `light` to 0.5 instead of amplifying noise.
- **Ring buffer** — 120 packets, up to 10 per POST oldest-first, dropped only on HTTP 200. Oldest
  is evicted when full. HTTP timeouts are 1.5 s so the sample loop is never parked for long.
- **WiFi** — `setSleep(false)`; if disconnected for >5 s it calls `disconnect()` + `begin()`. Never reboots.
- **OLED** — redraws at 4 Hz. `●`/`○` in the sketch are `*`/`o` (the 5×7 font has no filled circle).
  Sensor init failures print `MPU FAIL` / `OLED FAIL` and streaming continues.
- **LED** — amber breathe while booting, near-off while streaming, red pulse while buffering,
  200 ms hot pink on `energy > 0.8`. Set `LED_COMMON_ANODE` in `config.h` to match your module.
  The "off" state is a dim 2/255 red on purpose: a power bank that auto-shuts-off below ~50 mA will
  kill an idle band otherwise.

## Order of work

1. I2C scanner / `SELFTEST` — confirm `0x68` and `0x3C` before anything else.
2. One POST landing on `/ingest` (fake numbers are fine) — that unblocks software integration.
3. Real IMU numbers → real light numbers → serial fallback → OLED → LED.

Acceptance tests A.13 are in the handoff doc; run all nine before declaring it ready.
