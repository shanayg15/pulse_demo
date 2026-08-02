import { createReadStream, existsSync, readdirSync } from "node:fs";
import { createInterface } from "node:readline";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { loadLocalEnv } from "./load-env.mjs";

loadLocalEnv();

const args = process.argv.slice(2);
const flagValue = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const hasFlag = (name) => args.includes(name);

if (hasFlag("--help")) {
  console.log("Usage: npm run bridge -- [--port /dev/cu.usbserial-…] [--baud 115200] [--stdin] [--dry-run]");
  console.log("Firmware lines must begin with PULSE followed by one v1 packet object.");
  process.exit(0);
}

const baud = Number(flagValue("--baud") ?? "115200");
if (!Number.isInteger(baud) || baud <= 0) throw new Error("--baud must be a positive integer");

function findSerialPorts() {
  if (!existsSync("/dev")) return [];
  const candidates = process.platform === "darwin"
    ? [/^cu\.usbserial/i, /^cu\.usbmodem/i, /^cu\.SLAB_USBtoUART$/i, /^cu\.wchusbserial/i]
    : [/^ttyUSB/i, /^ttyACM/i];
  return readdirSync("/dev")
    .filter((name) => candidates.some((pattern) => pattern.test(name)))
    .map((name) => `/dev/${name}`)
    .sort();
}

function configurePort(port) {
  const selector = process.platform === "darwin" ? "-f" : "-F";
  const configured = spawnSync("stty", [selector, port, String(baud), "cs8", "-cstopb", "-parenb", "-ixon", "-ixoff", "raw"], {
    encoding: "utf8",
  });
  if (configured.status !== 0) {
    throw new Error(`Could not configure ${port}: ${(configured.stderr || "stty failed").trim()}`);
  }
}

function isPacketObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

async function runBridge(input, { dryRun = false, selfTest = false } = {}) {
  const ingestUrl = process.env.PULSE_INGEST_URL;
  const ingestKey = process.env.PULSE_INGEST_KEY;
  if (!dryRun && (!ingestUrl || !ingestKey)) {
    throw new Error("PULSE_INGEST_URL and PULSE_INGEST_KEY are required");
  }

  const stats = { forwarded: 0, ignored: 0, invalid: 0 };
  const lines = createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.startsWith("PULSE ")) {
      stats.ignored += 1;
      continue;
    }

    let packet;
    try {
      packet = JSON.parse(line.slice(6));
    } catch {
      stats.invalid += 1;
      console.error("[bridge] ignored malformed PULSE JSON");
      continue;
    }
    if (!isPacketObject(packet)) {
      stats.invalid += 1;
      console.error("[bridge] ignored a PULSE line that was not one packet object");
      continue;
    }

    if (dryRun) {
      stats.forwarded += 1;
      console.log(`[bridge] dry run · ${String(packet.device_id ?? "unknown")} · seq ${String(packet.seq ?? "?")}`);
      continue;
    }

    let attempt = 0;
    while (true) {
      try {
        const response = await fetch(ingestUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-pulse-key": ingestKey },
          body: JSON.stringify([packet]),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(`${response.status} ${JSON.stringify(result)}`);
        stats.forwarded += 1;
        const state = result.gated ? "heartbeat only · recorder idle" : `${result.accepted ?? 0} accepted`;
        console.log(`[bridge] ${String(packet.device_id ?? "unknown")} · seq ${String(packet.seq ?? "?")} · ${state}`);
        break;
      } catch (error) {
        attempt += 1;
        const waitMs = Math.min(5_000, 500 * (2 ** Math.min(attempt - 1, 4)));
        console.error(`[bridge] forward failed · retrying in ${waitMs}ms · ${error instanceof Error ? error.message : "unknown error"}`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
  }

  if (!selfTest) console.log(`[bridge] stream ended · ${stats.forwarded} forwarded · ${stats.invalid} invalid · ${stats.ignored} debug lines`);
  return stats;
}

if (hasFlag("--self-test")) {
  const packet = { v: 1, device_id: "band-test", source: "band", session_key: "OSL-TEST", seq: 7, uptime_ms: 7_000, energy: .4, swing: 120, jumps: 1, sway: .2, light: .7, light_raw: 2_800 };
  const fixture = Readable.from(["# boot complete\n", `PULSE ${JSON.stringify(packet)}\n`, "PULSE {broken}\n"]);
  const stats = await runBridge(fixture, { dryRun: true, selfTest: true });
  if (stats.forwarded !== 1 || stats.invalid !== 1 || stats.ignored !== 1) throw new Error("Serial bridge self-test failed");
  console.log("Serial bridge self-test passed");
  process.exit(0);
}

let input;
if (hasFlag("--stdin")) {
  input = process.stdin;
  console.log(`[bridge] reading stdin at ${baud} baud semantics`);
} else {
  let port = flagValue("--port");
  if (!port) {
    const ports = findSerialPorts();
    if (ports.length === 0) throw new Error("No USB serial device found. Connect the band or pass --port explicitly.");
    if (ports.length > 1) throw new Error(`Multiple USB serial devices found. Pass --port with one of: ${ports.join(", ")}`);
    [port] = ports;
  }
  if (!existsSync(port)) throw new Error(`Serial device not found: ${port}`);
  configurePort(port);
  input = createReadStream(port, { encoding: "utf8" });
  console.log(`[bridge] ${port} · ${baud} baud · forwarding PULSE lines`);
}

await runBridge(input, { dryRun: hasFlag("--dry-run") });
