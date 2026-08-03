#pragma once

// Copy this file to config.local.h and replace every placeholder. The copied
// file is gitignored so WiFi credentials and ingest keys stay off GitHub.
#define WIFI_SSID "YOUR_PHONE_HOTSPOT_NAME"
#define WIFI_PASS "YOUR_PHONE_HOTSPOT_PASSWORD"

#define INGEST_URL "https://YOUR_DEPLOYMENT.convex.site/ingest"
#define INGEST_KEY "YOUR_PULSE_INGEST_KEY"

// Change these when more than one band is active.
#define DEVICE_ID "band-01"
#define SESSION_KEY "OSL-DEMO"
