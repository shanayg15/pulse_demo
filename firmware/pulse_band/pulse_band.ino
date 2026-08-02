// Pulse band firmware — contract v1 (docs/FIRMWARE_HANDOFF.md)
//
// Once per second: sample IMU + LDR at 50 Hz, collapse 50 samples into five
// numbers, POST a JSON array to /ingest, mirror the packet to serial, draw the
// OLED, flash the LED on peaks.

#include <Wire.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClient.h>
#include <WiFiClientSecure.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_SSD1306.h>
#include <Adafruit_GFX.h>

#include "config.h"

// ---- Contract constants (must match packages/contract/src/constants.ts) ----
static const uint32_t SAMPLE_US = 20000;   // 50 Hz
static const int SAMPLES_PER_WINDOW = 50;
static const float ENERGY_FULL_SCALE_G = 1.5f;
static const float JUMP_THRESHOLD_G = 1.8f;
static const uint32_t JUMP_REFRACTORY_MS = 300;
static const float SWAY_FULL_SCALE = 0.35f;
static const float SWAY_LOWPASS_ALPHA = 0.11f;
static const int LIGHT_CAL_WINDOW_S = 60;
static const int LIGHT_MIN_SPAN = 200;
static const int SWING_TOP_N = 10;         // top-20% mean of |gyro|

static const int RING_CAPACITY = 120;      // buffered packets
static const int PACKETS_PER_POST = 10;
static const size_t PACKET_MAX = 224;

static const float RAD_TO_DPS = 57.2957795f;

// ---- Peripherals ----------------------------------------------------------
Adafruit_MPU6050 mpu;
Adafruit_SSD1306 display(128, 64, &Wire, -1);
bool mpuOk = false;
bool oledOk = false;

// ---- Runtime config (overridable over serial) ------------------------------
char sessionKey[16] = SESSION_KEY;
char ingestUrl[160] = INGEST_URL;

// ---- Calibration ----------------------------------------------------------
float gyroBias[3] = {0, 0, 0};   // deg/s
float gravityMag = 9.81f;

// ---- Sample scheduler -----------------------------------------------------
uint32_t nextSample = 0;
int sampleCount = 0;
uint32_t rateWindowStart = 0;
uint32_t rateSamples = 0;
float lastRateHz = 0;

// ---- Per-window accumulators ----------------------------------------------
float devSumSq = 0;              // energy
float swingTop[SWING_TOP_N];     // swing: running top-10 of |gyro|
int windowJumps = 0;             // jumps
uint32_t lastJumpMs = 0;         // refractory carries across windows
float swayLp = 1.0f;             // sway lowpass state (a_g at rest == 1)
bool swayLpPrimed = false;
double swaySum = 0, swaySumSq = 0;
uint32_t lightSum = 0;           // light
int lightSamples = 0;

// ---- Rolling 60 s light min/max -------------------------------------------
int lightHistory[LIGHT_CAL_WINDOW_S];
int lightHistoryCount = 0;
int lightHistoryHead = 0;

// ---- Latest window (display + LED) ----------------------------------------
float lastEnergy = 0, lastSwing = 0, lastLight = 0.5f;
int lastLightRaw = 0;
uint32_t cumulativeJumps = 0;
uint32_t seq = 0;

// ---- Packet ring ----------------------------------------------------------
char ring[RING_CAPACITY][PACKET_MAX];
int ringHead = 0;   // oldest
int ringCount = 0;

// ---- Network / display / LED state ----------------------------------------
uint32_t lastPostMs = 0;
uint32_t wifiDownSinceMs = 0;
uint32_t lastDisplayMs = 0;
uint32_t peakFlashUntilMs = 0;
uint32_t ledPhaseMs = 0;
enum LedMode { LED_BOOT, LED_STREAMING, LED_BUFFERING };
LedMode ledMode = LED_BOOT;

// ===========================================================================
// LED
// ===========================================================================
static void ledWrite(int r, int g, int b) {
#if LED_COMMON_ANODE
  r = 255 - r;
  g = 255 - g;
  b = 255 - b;
#endif
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(PIN_LED_R, r);
  ledcWrite(PIN_LED_G, g);
  ledcWrite(PIN_LED_B, b);
#else
  ledcWrite(0, r);
  ledcWrite(1, g);
  ledcWrite(2, b);
#endif
}

static void ledSetup() {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(PIN_LED_R, 5000, 8);
  ledcAttach(PIN_LED_G, 5000, 8);
  ledcAttach(PIN_LED_B, 5000, 8);
#else
  ledcSetup(0, 5000, 8);
  ledcSetup(1, 5000, 8);
  ledcSetup(2, 5000, 8);
  ledcAttachPin(PIN_LED_R, 0);
  ledcAttachPin(PIN_LED_G, 1);
  ledcAttachPin(PIN_LED_B, 2);
#endif
  ledWrite(0, 0, 0);
}

static void serviceLed() {
  uint32_t now = millis();
  if (now < peakFlashUntilMs) {          // 200 ms hot pink
    ledWrite(255, 20, 120);
    return;
  }
  switch (ledMode) {
    case LED_BOOT: {                      // slow amber breathe
      float phase = (now % 2000) / 2000.0f;
      float level = (1.0f - cosf(phase * 2 * PI)) * 0.5f;
      ledWrite((int)(255 * level), (int)(140 * level), 0);
      break;
    }
    case LED_BUFFERING: {                 // slow red pulse, 0.5 Hz
      float phase = (now % 2000) / 2000.0f;
      float level = (1.0f - cosf(phase * 2 * PI)) * 0.5f;
      // Keep a dim floor so low-current power banks do not auto-shut-off.
      ledWrite((int)(20 + 200 * level), 0, 0);
      break;
    }
    case LED_STREAMING:
    default:
      ledWrite(2, 0, 0);                  // near-off, holds ~a few mA of load
      break;
  }
}

// ===========================================================================
// OLED
// ===========================================================================
static void oledBoot(const char* line, const char* sub) {
  if (!oledOk) return;
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(2);
  display.setCursor(0, 16);
  display.println(line);
  if (sub) {
    display.setTextSize(1);
    display.setCursor(0, 48);
    display.println(sub);
  }
  display.display();
}

static void serviceDisplay() {
  if (!oledOk) return;
  uint32_t now = millis();
  if (now - lastDisplayMs < 250) return;   // 4 Hz
  lastDisplayMs = now;

  bool online = WiFi.status() == WL_CONNECTED && ringCount == 0;

  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.print("PULSE");
  display.setCursor(60, 0);
  display.print(DEVICE_ID);
  display.setCursor(120, 0);
  display.print(online ? "*" : "o");

  display.setTextSize(3);
  display.setCursor(28, 14);
  display.print(lastEnergy, 2);

  int barWidth = (int)(lastEnergy * 124.0f);
  display.drawRect(0, 40, 128, 8, SSD1306_WHITE);
  if (barWidth > 0) display.fillRect(2, 42, min(barWidth, 124), 4, SSD1306_WHITE);

  display.setTextSize(1);
  display.setCursor(0, 56);
  display.printf("SWG %3d JMP %2lu LGT", (int)lastSwing, (unsigned long)cumulativeJumps);
  int lightBar = (int)(lastLight * 8.0f);
  display.fillRect(116, 64 - lightBar, 8, lightBar, SSD1306_WHITE);

  display.display();
}

// ===========================================================================
// Packet ring
// ===========================================================================
static void ringPush(const char* packet) {
  int slot;
  if (ringCount == RING_CAPACITY) {          // drop oldest
    slot = ringHead;
    ringHead = (ringHead + 1) % RING_CAPACITY;
  } else {
    slot = (ringHead + ringCount) % RING_CAPACITY;
    ringCount++;
  }
  strncpy(ring[slot], packet, PACKET_MAX - 1);
  ring[slot][PACKET_MAX - 1] = '\0';
}

static void ringDrop(int count) {
  if (count > ringCount) count = ringCount;
  ringHead = (ringHead + count) % RING_CAPACITY;
  ringCount -= count;
}

// ===========================================================================
// Sampling
// ===========================================================================
static void swingReset() {
  for (int i = 0; i < SWING_TOP_N; i++) swingTop[i] = 0;
}

static void swingOffer(float value) {
  // swingTop is kept ascending; slot 0 is the smallest of the current top-10.
  if (value <= swingTop[0]) return;
  int i = 0;
  while (i + 1 < SWING_TOP_N && swingTop[i + 1] < value) {
    swingTop[i] = swingTop[i + 1];
    i++;
  }
  swingTop[i] = value;
}

static void windowReset() {
  devSumSq = 0;
  swingReset();
  windowJumps = 0;
  swaySum = 0;
  swaySumSq = 0;
  lightSum = 0;
  lightSamples = 0;
}

static void sampleOnce() {
  float ax = 0, ay = 0, az = 0, gx = 0, gy = 0, gz = 0;
  if (mpuOk) {
    sensors_event_t a, g, temp;
    mpu.getEvent(&a, &g, &temp);
    ax = a.acceleration.x;
    ay = a.acceleration.y;
    az = a.acceleration.z;
    gx = g.gyro.x * RAD_TO_DPS;
    gy = g.gyro.y * RAD_TO_DPS;
    gz = g.gyro.z * RAD_TO_DPS;
  }

  float aMag = sqrtf(ax * ax + ay * ay + az * az);
  float aG = aMag / gravityMag;

  // 1. energy
  float dev = aG - 1.0f;
  devSumSq += dev * dev;

  // 2. swing
  float dx = gx - gyroBias[0];
  float dy = gy - gyroBias[1];
  float dz = gz - gyroBias[2];
  swingOffer(sqrtf(dx * dx + dy * dy + dz * dz));

  // 3. jumps (300 ms refractory, carries across windows)
  uint32_t now = millis();
  if (aG > JUMP_THRESHOLD_G && (now - lastJumpMs) >= JUMP_REFRACTORY_MS) {
    lastJumpMs = now;
    windowJumps++;
    cumulativeJumps++;
  }

  // 4. sway (2 Hz single-pole IIR, variance over the window)
  if (!swayLpPrimed) {
    swayLp = aG;
    swayLpPrimed = true;
  } else {
    swayLp += SWAY_LOWPASS_ALPHA * (aG - swayLp);
  }
  swaySum += swayLp;
  swaySumSq += (double)swayLp * swayLp;

  // 5. light
  lightSum += analogRead(PIN_LDR);
  lightSamples++;

  rateSamples++;
}

static float computeLight(int raw) {
  lightHistory[lightHistoryHead] = raw;
  lightHistoryHead = (lightHistoryHead + 1) % LIGHT_CAL_WINDOW_S;
  if (lightHistoryCount < LIGHT_CAL_WINDOW_S) lightHistoryCount++;

  int lo = 4095, hi = 0;
  for (int i = 0; i < lightHistoryCount; i++) {
    if (lightHistory[i] < lo) lo = lightHistory[i];
    if (lightHistory[i] > hi) hi = lightHistory[i];
  }
  if (hi - lo < LIGHT_MIN_SPAN) return 0.5f;
  float value = (float)(raw - lo) / (float)(hi - lo);
  return constrain(value, 0.0f, 1.0f);
}

static const char* PKT_FMT =
  "{\"v\":1,\"device_id\":\"%s\",\"source\":\"band\",\"session_key\":\"%s\","
  "\"seq\":%lu,\"uptime_ms\":%lu,\"energy\":%.3f,\"swing\":%.1f,"
  "\"jumps\":%d,\"sway\":%.3f,\"light\":%.3f,\"light_raw\":%d}";

static void closeWindow() {
  int n = SAMPLES_PER_WINDOW;

  float energy = sqrtf(devSumSq / n) / ENERGY_FULL_SCALE_G;
  energy = constrain(energy, 0.0f, 1.0f);

  float swingSum = 0;
  for (int i = 0; i < SWING_TOP_N; i++) swingSum += swingTop[i];
  float swing = constrain(swingSum / SWING_TOP_N, 0.0f, 2000.0f);

  double mean = swaySum / n;
  double variance = (swaySumSq / n) - (mean * mean);
  if (variance < 0) variance = 0;
  float sway = constrain((float)(variance / SWAY_FULL_SCALE), 0.0f, 1.0f);

  int lightRaw = lightSamples > 0 ? (int)(lightSum / lightSamples) : 0;
  float light = computeLight(lightRaw);

  int jumps = min(windowJumps, 20);

  lastEnergy = energy;
  lastSwing = swing;
  lastLight = light;
  lastLightRaw = lightRaw;

  char packet[PACKET_MAX];
  snprintf(packet, sizeof(packet), PKT_FMT, DEVICE_ID, sessionKey,
           (unsigned long)seq, (unsigned long)millis(), energy, swing,
           jumps, sway, light, lightRaw);
  seq++;

  Serial.print("PULSE ");           // serial fallback — npm run bridge reads this
  Serial.println(packet);

  ringPush(packet);

  if (energy > 0.8f) peakFlashUntilMs = millis() + 200;

  windowReset();
}

// ===========================================================================
// Network
// ===========================================================================
static void wifiBegin() {
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

static bool postBatch() {
  int count = min(ringCount, PACKETS_PER_POST);
  if (count == 0) return true;

  String body = "[";
  for (int i = 0; i < count; i++) {
    if (i > 0) body += ",";
    body += ring[(ringHead + i) % RING_CAPACITY];
  }
  body += "]";

  bool secure = strncmp(ingestUrl, "https://", 8) == 0;
  WiFiClient plain;
  WiFiClientSecure tls;
  if (secure) tls.setInsecure();   // hackathon: skip the root CA blob

  HTTPClient http;
  http.setConnectTimeout(1500);
  http.setTimeout(1500);
  bool begun = secure ? http.begin(tls, ingestUrl) : http.begin(plain, ingestUrl);
  if (!begun) {
    Serial.println("# http begin failed");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-pulse-key", INGEST_KEY);
  int code = http.POST(body);
  bool ok = code == 200;
  if (ok) {
    ringDrop(count);
  } else {
    Serial.printf("# POST %d %s\n", code, http.getString().c_str());
  }
  http.end();
  return ok;
}

static void serviceNetwork() {
  uint32_t now = millis();

  if (WiFi.status() != WL_CONNECTED) {
    ledMode = LED_BUFFERING;
    if (wifiDownSinceMs == 0) wifiDownSinceMs = now;
    if (now - wifiDownSinceMs > 5000) {     // reconnect, never reboot
      Serial.println("# wifi reconnect");
      WiFi.disconnect();
      wifiBegin();
      wifiDownSinceMs = now;
    }
    return;
  }
  wifiDownSinceMs = 0;

  if (ringCount == 0) {
    ledMode = LED_STREAMING;
    return;
  }
  if (now - lastPostMs < 250) return;
  lastPostMs = now;
  ledMode = postBatch() && ringCount == 0 ? LED_STREAMING : LED_BUFFERING;
}

// ===========================================================================
// Calibration
// ===========================================================================
static void calibrate() {
  oledBoot("HOLD STILL", "calibrating 2s");
  Serial.println("# calibrating, hold still");
  ledMode = LED_BOOT;

  double gxSum = 0, gySum = 0, gzSum = 0, aSum = 0;
  int n = 0;
  uint32_t until = millis() + 2000;
  uint32_t next = micros();
  while (millis() < until) {
    if ((int32_t)(micros() - next) >= 0) {
      next += SAMPLE_US;
      if (mpuOk) {
        sensors_event_t a, g, temp;
        mpu.getEvent(&a, &g, &temp);
        gxSum += g.gyro.x * RAD_TO_DPS;
        gySum += g.gyro.y * RAD_TO_DPS;
        gzSum += g.gyro.z * RAD_TO_DPS;
        aSum += sqrt((double)a.acceleration.x * a.acceleration.x +
                     (double)a.acceleration.y * a.acceleration.y +
                     (double)a.acceleration.z * a.acceleration.z);
      }
      n++;
    }
    serviceLed();
  }

  if (mpuOk && n > 0) {
    gyroBias[0] = gxSum / n;
    gyroBias[1] = gySum / n;
    gyroBias[2] = gzSum / n;
    float measured = aSum / n;
    if (measured > 5.0f && measured < 15.0f) gravityMag = measured;
  }
  Serial.printf("# cal bias %.2f %.2f %.2f gravity %.3f (n=%d)\n",
                gyroBias[0], gyroBias[1], gyroBias[2], gravityMag, n);

  swayLpPrimed = false;
  windowReset();
  sampleCount = 0;
  nextSample = micros();
}

// ===========================================================================
// Serial commands
// ===========================================================================
static void i2cScan() {
  Serial.print("# i2c:");
  for (uint8_t addr = 1; addr < 127; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) Serial.printf(" 0x%02X", addr);
  }
  Serial.println();
}

static void selfTest() {
  i2cScan();
  if (mpuOk) {
    sensors_event_t a, g, temp;
    mpu.getEvent(&a, &g, &temp);
    Serial.printf("# imu a %.2f %.2f %.2f | g %.2f %.2f %.2f dps\n",
                  a.acceleration.x, a.acceleration.y, a.acceleration.z,
                  g.gyro.x * RAD_TO_DPS, g.gyro.y * RAD_TO_DPS, g.gyro.z * RAD_TO_DPS);
  } else {
    Serial.println("# MPU FAIL");
  }
  Serial.printf("# adc%d raw %d\n", PIN_LDR, analogRead(PIN_LDR));
  Serial.printf("# oled %s\n", oledOk ? "ok" : "FAIL");
  Serial.printf("# wifi status %d ip %s rssi %d\n",
                WiFi.status(), WiFi.localIP().toString().c_str(), WiFi.RSSI());
  Serial.printf("# heap %u buffered %d seq %lu\n",
                (unsigned)ESP.getFreeHeap(), ringCount, (unsigned long)seq);
  Serial.printf("# url %s key %s\n", ingestUrl, sessionKey);
}

static void handleSerial() {
  static char line[192];
  static size_t len = 0;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c != '\n') {
      if (len < sizeof(line) - 1) line[len++] = c;
      continue;
    }
    line[len] = '\0';
    len = 0;

    if (strcmp(line, "SELFTEST") == 0) {
      selfTest();
    } else if (strcmp(line, "CAL") == 0) {
      calibrate();
    } else if (strcmp(line, "RATE") == 0) {
      Serial.printf("# rate %.1f Hz\n", lastRateHz);
    } else if (strncmp(line, "KEY ", 4) == 0) {
      strncpy(sessionKey, line + 4, sizeof(sessionKey) - 1);
      sessionKey[sizeof(sessionKey) - 1] = '\0';
      Serial.printf("# session_key %s\n", sessionKey);
    } else if (strncmp(line, "URL ", 4) == 0) {
      strncpy(ingestUrl, line + 4, sizeof(ingestUrl) - 1);
      ingestUrl[sizeof(ingestUrl) - 1] = '\0';
      Serial.printf("# url %s\n", ingestUrl);
    } else if (line[0] != '\0') {
      Serial.printf("# unknown command: %s\n", line);
    }
  }
}

// ===========================================================================
// setup / loop
// ===========================================================================
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("# pulse band boot, contract v1");

  ledSetup();
  Wire.begin(21, 22);
  Wire.setClock(400000);

  oledOk = display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR);
  if (!oledOk) Serial.println("# OLED FAIL");

  mpuOk = mpu.begin(MPU_ADDR, &Wire);
  if (mpuOk) {
    mpu.setAccelerometerRange(MPU6050_RANGE_8_G);
    mpu.setGyroRange(MPU6050_RANGE_1000_DEG);
    mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);
  } else {
    Serial.println("# MPU FAIL");
    if (oledOk) oledBoot("MPU FAIL", "streaming anyway");
  }

  analogReadResolution(12);
  analogSetPinAttenuation(PIN_LDR, ADC_11db);

  windowReset();
  calibrate();

  oledBoot("WIFI...", WIFI_SSID);
  wifiBegin();

  nextSample = micros();
  rateWindowStart = millis();
}

void loop() {
  uint32_t now = micros();
  if ((int32_t)(now - nextSample) >= 0) {
    nextSample += SAMPLE_US;
    // A slow POST can leave us behind; catch up a little, then resync rather
    // than firing a burst of back-to-back samples.
    if ((int32_t)(now - nextSample) > 200000) nextSample = now + SAMPLE_US;
    sampleOnce();
    if (++sampleCount >= SAMPLES_PER_WINDOW) {
      closeWindow();
      sampleCount = 0;
    }
  }

  uint32_t ms = millis();
  if (ms - rateWindowStart >= 5000) {
    lastRateHz = rateSamples * 1000.0f / (ms - rateWindowStart);
    rateWindowStart = ms;
    rateSamples = 0;
  }

  serviceNetwork();
  serviceDisplay();
  serviceLed();
  handleSerial();
}
