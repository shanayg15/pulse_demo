#pragma once

// Keep network credentials and deployment keys in config.local.h. That file is
// intentionally gitignored. Copy config.local.example.h to get started.
#if defined(__has_include)
#  if __has_include("config.local.h")
#    include "config.local.h"
#  endif
#endif

// ---- Identity -------------------------------------------------------------
// device_id must be unique per physical band. session_key is 4..12 chars.
#ifndef DEVICE_ID
#  define DEVICE_ID "band-01"
#endif
#ifndef SESSION_KEY
#  define SESSION_KEY "OSL-DEMO"
#endif

// ---- Network --------------------------------------------------------------
// Phone hotspot, not venue WiFi.
#ifndef WIFI_SSID
#  define WIFI_SSID "YOUR_WIFI_SSID"
#endif
#ifndef WIFI_PASS
#  define WIFI_PASS "YOUR_WIFI_PASSWORD"
#endif

// Production:  https://<deployment>.convex.site/ingest
// Local dev:   http://<laptop-lan-ip>:3211/ingest   (npx convex dev, anonymous local)
#ifndef INGEST_URL
#  define INGEST_URL "https://YOUR_DEPLOYMENT.convex.site/ingest"
#endif
#ifndef INGEST_KEY
#  define INGEST_KEY "YOUR_PULSE_INGEST_KEY"
#endif

// ---- Hardware -------------------------------------------------------------
// I2C remapped off the stock 21/22 — only the ADC1 header is reachable on this
// build. Any output-capable pins work; the ESP32 routes I2C through the GPIO matrix.
#define PIN_SDA 32
#define PIN_SCL 33

#define PIN_LDR 34   // ADC1 only. ADC2 pins are dead while WiFi is up.
// Everything lives on the ADC1 header. 25/26/27 are output-capable (the ADC2
// restriction only affects analog reads, not PWM output), so the LED is fine here.
#define PIN_LED_R 25
#define PIN_LED_G 26
#define PIN_LED_B 27

// Common-anode RGB modules need inverted PWM values.
#define LED_COMMON_ANODE 1

#define OLED_ADDR 0x3C   // some modules are 0x3D
#define MPU_ADDR 0x68    // 0x69 means AD0 is floating; tie it to GND
