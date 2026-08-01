## Pulse — Firmware Handoff

**To:** Teammate 1 (firmware) and Teammate 2 (hardware)
**From:** Software
**Contract version:** 1 (frozen)

You own everything up to and including the HTTP POST. I own everything after it. The interface between us is one JSON packet, defined below. If you send exactly this, the entire product works.

### A.1 What the band does

Once per second, forever:

1. Sample the IMU and the photoresistor at 50 Hz.
2. Collapse the last 50 samples into five numbers.
3. Emit one JSON packet.
4. Show the current energy on the OLED and flash the LED on a peak.

That's it. No filesystem, no BLE, no display menus, no buttons.

### A.2 Pinout

| Signal | Pin | Notes |
|---|---|---|
| I2C SDA | **GPIO21** | Shared: MPU6050 + OLED |
| I2C SCL | **GPIO22** | Shared |
| Photoresistor AO | **GPIO34** | **Must be an ADC1 pin.** See the warning below. |
| RGB LED R | GPIO25 | PWM |
| RGB LED G | GPIO26 | PWM |
| RGB LED B | GPIO27 | PWM |
| Power | 5V USB from power bank | ESP32 regulates to 3.3V for sensors |

> ### ⚠️ The one that will cost you an hour if you miss it
> **ADC2 pins do not work while WiFi is active on the ESP32.** GPIO 0, 2, 4, 12–15, 25–27 are ADC2. If you wire the photoresistor to any of those, `analogRead()` returns garbage or blocks the moment WiFi connects — and it will work perfectly on the bench with WiFi off, which is the worst kind of bug.
>
> **Use GPIO34.** It is ADC1 and input-only, which is exactly what a sensor input should be.
> (GPIO25/26/27 are fine for the LED — the ADC2 restriction only affects analog *reads*, not digital output.)

**Photoresistor wiring:** if you're using the 3-pin module, use its `AO` (analog) output, not `DO`. If you're wiring a bare LDR: 3.3V → LDR → junction → 10 kΩ → GND, junction to GPIO34.

**I2C addresses:** MPU6050 at `0x68` (AD0 tied low — if you read `0x69`, AD0 is floating high, tie it to GND). OLED at `0x3C` (some modules are `0x3D`). **No conflicts.** Run an I2C scanner first thing and paste the output in chat — it takes 2 minutes and confirms both devices before any real code runs.

> ### ⚠️ Power bank gotcha
> Many USB power banks auto-shut-off when current draw drops below ~50–100 mA. An idle ESP32 draws less than that and your band will die on the demo table for no visible reason. Test the specific bank for 10 minutes with the band idle **today**. If it cuts out: keep the WiFi radio active (don't use light sleep), and/or set the RGB LED to a dim always-on state to hold the load up.

### A.3 Libraries

```
Adafruit_MPU6050   (+ Adafruit_Sensor, Adafruit_BusIO)
Adafruit_SSD1306   (+ Adafruit_GFX)
WiFi.h, HTTPClient.h, WiFiClientSecure.h   (core)
```

**Do not install ArduinoWebsockets.** We changed transport to HTTP POST. Reasons: the backend's ingest surface is an HTTP endpoint, reconnect logic under venue WiFi is a time sink, and at 1 Hz the overhead is irrelevant. HTTP also gives us retry-with-backlog for free.

**ArduinoJson is optional.** A single `snprintf` produces the packet; skipping the dependency is one less thing to install. Format string is in A.7.

### A.4 Sensor configuration

```cpp
mpu.setAccelerometerRange(MPU6050_RANGE_8_G);    // headroom for jumps; ±2G clips instantly
mpu.setGyroRange(MPU6050_RANGE_1000_DEG);        // arm swings hit 500–900 °/s
mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);      // kills high-freq noise, keeps human motion

analogReadResolution(12);                         // 0..4095
analogSetPinAttenuation(34, ADC_11db);            // full ~0–3.3V range
```

**Boot calibration — 2 seconds, band held still.** Compute and store:
- `gyroBias[3]` — mean gyro reading (subtract from every later sample)
- `gravityMag` — mean of `|a|`, should be ≈ 9.81 m/s². Use the measured value, not the constant.

Show `HOLD STILL` on the OLED during calibration so whoever's wearing it doesn't ruin it.

### A.5 The five numbers (must match the software exactly)

Sample at 50 Hz into a 50-sample window. At window close, compute:

```cpp
// 1. energy  — overall body intensity, 0..1
//    a_g[i] = |accel_vector_i| / gravityMag        (in g)
//    dev[i] = a_g[i] - 1.0                          (deviation from rest)
//    energy = clamp( sqrt(mean(dev[i]^2)) / 1.5 , 0, 1 )

// 2. swing   — arm speed, deg/s (sent RAW, not normalized)
//    g_mag[i] = |gyro_vector_i - gyroBias|  in deg/s
//    swing = mean of the top 10 values of g_mag   (top-20% mean, not the max —
//                                                  a single spike shouldn't define the second)

// 3. jumps   — count in THIS window only, not cumulative
//    count i where a_g[i] > 1.8 AND at least 300 ms since the last counted jump.
//    The 300 ms refractory carries ACROSS window boundaries — keep lastJumpMs global.

// 4. sway    — slow motion, 0..1
//    Low-pass a_g at 2 Hz (single-pole IIR: y += 0.11 * (x - y) at 50 Hz).
//    sway = clamp( variance(lowpassed) / 0.35 , 0, 1 )

// 5. light   — normalized stage light, 0..1
//    raw = mean(analogRead(34)) over the window   → send as light_raw
//    Keep a rolling 60-second min and max of raw.
//    if (max - min) < 200:  light = 0.5           // flat lighting, don't amplify noise
//    else:                  light = clamp( (raw - min) / (max - min), 0, 1 )
```

**Why auto-calibrating light:** a photoresistor's absolute reading depends on the resistor, the ambient, and which way the band is facing. What we care about is *change* — a drop, a strobe, a blackout. Rolling min/max makes the channel meaningful in any venue with zero tuning. Send `light_raw` too so I can audit it.

**A note on `swing`:** send it raw in deg/s. Do not normalize on-device. I normalize for display; keeping the physical unit means I can change the display scale without reflashing you.

### A.6 Timing

Use a `micros()` scheduler, never `delay()`:

```cpp
const uint32_t SAMPLE_US = 20000;   // 50 Hz
static uint32_t nextSample = 0;
void loop() {
  uint32_t now = micros();
  if ((int32_t)(now - nextSample) >= 0) {
    nextSample += SAMPLE_US;
    sampleOnce();
    if (++sampleCount >= 50) { closeWindow(); sampleCount = 0; }
  }
  serviceNetwork();   // non-blocking-ish; POST happens here
  serviceDisplay();   // OLED redraw at ~4 Hz, not every loop
}
```

**Do not send wall-clock time.** You have no RTC. Send `uptime_ms = millis()` and `seq`. The server timestamps everything on receive and back-dates within a batch using `uptime_ms` deltas. This is deliberate — it removes clock sync from the integration entirely.

### A.7 The packet

Exactly this shape. `POST` a JSON **array** of 1–10 packets.

```json
[{"v":1,"device_id":"band-01","source":"band","session_key":"OSL-A7Q2","seq":137,"uptime_ms":137204,"energy":0.42,"swing":118.3,"jumps":2,"sway":0.08,"light":0.71,"light_raw":2934}]
```

```cpp
// snprintf format for one packet
static const char* PKT_FMT =
  "{\"v\":1,\"device_id\":\"%s\",\"source\":\"band\",\"session_key\":\"%s\","
  "\"seq\":%lu,\"uptime_ms\":%lu,\"energy\":%.3f,\"swing\":%.1f,"
  "\"jumps\":%d,\"sway\":%.3f,\"light\":%.3f,\"light_raw\":%d}";
```

Field rules:
- `v` is always `1`. If I bump it, I'll tell you in person.
- `device_id` — hardcode `"band-01"` / `"band-02"`. Must be unique per physical band.
- `session_key` — hardcode. I will give you the exact strings. It's how a band maps to a fan's page.
- `jumps` is **per window**, not cumulative. This trips people up.
- All floats: 3 decimals is plenty. Don't send `0.4200000006`.

### A.8 Transport

```cpp
WiFiClientSecure client;
client.setInsecure();          // skip cert validation — fine for a hackathon, saves a root CA blob
HTTPClient http;
http.begin(client, INGEST_URL);          // https://<deployment>.convex.site/ingest
http.addHeader("Content-Type", "application/json");
http.addHeader("x-pulse-key", INGEST_KEY);
int code = http.POST(body);
// 200 → drop the sent packets from the buffer
// anything else → keep them, retry next second, print the response body to serial
http.end();
```

**Retry buffer:** a 120-entry ring of packets. On POST failure, keep them. Next POST carries up to 10 (oldest first). If the ring fills, drop the oldest. **Never block the sample loop on the network** — a dropped second of data is invisible; a frozen band is not.

**WiFi:** connect to the phone hotspot, not venue WiFi.
```cpp
const char* SSID = "pulse-net";
const char* PASS = "<from chat>";
```
Set `WiFi.setSleep(false);` — WiFi power save adds hundreds of ms of latency and makes the demo feel laggy.
Reconnect logic: if `WiFi.status() != WL_CONNECTED` for > 5s, call `WiFi.disconnect(); WiFi.begin(...)`. Do not reboot.

### A.9 Serial fallback — build this, it is our WiFi insurance

Regardless of network state, print every packet to serial at **115200** with a `PULSE ` prefix:

```
PULSE {"v":1,"device_id":"band-01",...}
```

If the venue network fails completely, I run `npm run bridge` on the laptop, it reads USB serial and forwards to the backend, and the demo is identical. **This costs you one `Serial.println()` and it is the single highest-value line in the firmware.**

Prefix rule: everything that is *not* a packet must not start with `PULSE `. Use `# ` for debug lines so my parser can ignore them.

### A.10 OLED

128×64, I2C `0x3C`. Redraw at 4 Hz, not 50 — full-buffer I2C redraws are slow and will eat your sample timing.

```
┌────────────────────────┐
│ PULSE      band-01  ●  │  ← ● = WiFi connected, ○ = buffering
│                        │
│      0.84              │  ← energy, size 3 font, the big number
│ ████████████████░░░░   │  ← energy bar, 0..1
│                        │
│ SWG 118   JMP 41  LGT ▄│  ← swing, cumulative jumps, light as a mini bar
└────────────────────────┘
```

During boot: `HOLD STILL` + a 2-second countdown, then `WIFI...`, then the live screen. If the sensors fail to init, print `MPU FAIL` / `OLED FAIL` and keep running — a band with a dead OLED should still stream.

### A.11 RGB LED

| State | Behavior |
|---|---|
| Booting / calibrating | Slow amber breathe |
| Connected, streaming | Off (a light on someone's wrist all night is annoying) |
| **Peak detected** (`energy > 0.8` sustained 1s) | 200 ms hot pink flash |
| Buffering / WiFi down | Slow red pulse, 0.5 Hz |

Use LEDC PWM. On ESP32 Arduino core 3.x: `ledcAttach(pin, 5000, 8)`. On core 2.x: `ledcSetup(ch, 5000, 8); ledcAttachPin(pin, ch);`. Check which core version is installed before writing it — the API changed and the error message is not obvious.

Check whether your RGB module is **common anode** (write `255 - value`) or **common cathode** (write `value`). Wrong guess = inverted colors, 30 seconds to fix, 20 minutes to notice.

### A.12 Serial commands (for my debugging and yours)

Read a line from serial and handle:

| Command | Effect |
|---|---|
| `SELFTEST` | Print I2C scan results, one raw IMU reading, one raw ADC reading, WiFi status, free heap |
| `CAL` | Redo the 2-second still calibration |
| `RATE` | Print actual achieved sample rate over the last 5s (should be ~50.0) |
| `KEY <session_key>` | Override `session_key` at runtime — lets me repoint a band without a reflash |
| `URL <url>` | Override the ingest URL at runtime — same reason |

`KEY` and `URL` will save us both real time tomorrow. They're each 5 lines.

### A.13 Acceptance tests — do these before you tell me it's ready

1. `SELFTEST` shows both I2C devices at `0x68` and `0x3C`.
2. `RATE` reports 49–51 Hz sustained for 60 seconds.
3. Band flat and still on the table for 10s: `energy < 0.05`, `swing < 5`, `jumps == 0`. **If a still band reports energy, your gravity calibration is wrong.**
4. Shake the band hard: `energy > 0.6`, `swing > 200`.
5. Jump while wearing it, 5 times: total `jumps` across windows equals 5 (±1).
6. Cover the photoresistor with a hand: `light` goes to ~0 within 2s. Shine a phone torch on it: `light` goes to ~1.
7. `curl` the `/health` endpoint from the laptop and confirm 200 before debugging any POST failure.
8. Kill the WiFi mid-stream for 20s, then restore: no reboot, packets resume, buffered packets arrive.
9. Unplug USB from the laptop and run on the power bank for 10 minutes: still streaming.

When 1–9 pass, message me the last 10 lines of serial output and I'll confirm the packets are landing.

### A.14 What I need from you, in priority order

1. **A single valid POST landing on `/health`'s sibling `/ingest` from the band.** Even one packet with fake numbers. That unblocks integration.
2. Real IMU numbers in the packet.
3. Real light numbers in the packet.
4. Serial fallback line.
5. OLED.
6. LED.

If we run out of time, we ship with 1–4 and no display. The screens are the demo; the OLED is garnish.

---
