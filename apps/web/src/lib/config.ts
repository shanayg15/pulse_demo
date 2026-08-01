export const DEFAULT_SHOW_SLUG = import.meta.env?.VITE_DEFAULT_SHOW || "phoenix-lands-stage-2026";
export const PHONE_INGEST_URL = import.meta.env?.VITE_PULSE_INGEST_URL
  || (location.hostname === "127.0.0.1" || location.hostname === "localhost" ? "http://127.0.0.1:3211/ingest" : "");
export const PHONE_INGEST_KEY = import.meta.env?.VITE_PULSE_INGEST_KEY || "";
