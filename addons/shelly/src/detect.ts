// Erkennung beim Verbindungstest: was ein Shelly kann (schalten, messen), Kanäle und Modell
import type { ShellyInfo } from "./client.js";

type Json = Record<string, unknown>;

export const SWITCH = "switch@1";
export const METER = "meter.power@1";

/** Höchstlänge von `model` im Testergebnis (Schema des Core) */
const MAX_MODEL = 80;

export interface Detected {
  provides: string[];
  channels: number;
  model: string;
}

/** `channel`: Kanal fehlt; `unsupported`: weder Schalter noch Zähler (z. B. Shelly i4) */
export type DetectError = { error: "channel"; channels: number } | { error: "unsupported" };

/**
 * Gen1-Geräte, die `meters[]` melden, aber nicht messen (Wert immer 0). Quelle: Shelly API Gen1,
 * https://shelly-api-docs.shelly.cloud/gen1/ (Shelly 1, Shelly 1L, Shelly i3)
 */
export const GEN1_WITHOUT_METER = ["SHSW-1", "SHSW-L", "SHIX3-1"];

/** Fähigkeiten aus `Shelly.GetStatus` (Gen2+) bzw. `/status` (Gen1) für den gewählten Kanal */
export function detect(info: ShellyInfo, status: Json, channel: number): Detected | DetectError {
  const found = info.gen >= 2 ? ofGen2(status, channel) : ofGen1(info, status, channel);
  if (found === null) return { error: "unsupported" };
  if (channel >= found.channels) return { error: "channel", channels: found.channels };
  return { provides: found.provides, channels: found.channels, model: modelName(info) };
}

interface Found {
  provides: string[];
  channels: number;
}

/** `switch:N` (mit `apower` misst er), `em:0` (Summe der Phasen), `em1:N`, `pm1:N` */
function ofGen2(status: Json, channel: number): Found | null {
  const switches = keysOf(status, "switch");
  if (switches > 0) {
    const sw = obj(status[`switch:${channel}`]);
    const measures = typeof sw.apower === "number";
    return { provides: measures ? [SWITCH, METER] : [SWITCH], channels: switches };
  }
  if (status["em:0"] !== undefined) return { provides: [METER], channels: 1 };
  const meters = Math.max(keysOf(status, "em1"), keysOf(status, "pm1"));
  return meters > 0 ? { provides: [METER], channels: meters } : null;
}

/** `emeters[]` (3EM als ein Kanal), `relays[]` und `meters[]` (außer `GEN1_WITHOUT_METER`) */
function ofGen1(info: ShellyInfo, status: Json, channel: number): Found | null {
  const emeters = listOf(status.emeters);
  if (emeters.length > 0)
    return { provides: [METER], channels: emeters.length === 3 ? 1 : emeters.length };
  const relays = listOf(status.relays);
  const measures =
    listOf(status.meters)[channel] !== undefined && !GEN1_WITHOUT_METER.includes(info.app);
  if (relays.length > 0)
    return { provides: measures ? [SWITCH, METER] : [SWITCH], channels: relays.length };
  return null;
}

/** Bekannte Gen1-Typen; andere heißen „Shelly <type>“ */
const GEN1_MODELS: Record<string, string> = {
  "SHPLG-S": "Plug S",
  "SHPLG-1": "Plug",
  "SHPLG2-1": "Plug",
  "SHPLG-U1": "Plug US",
  "SHSW-1": "1",
  "SHSW-PM": "1PM",
  "SHSW-L": "1L",
  "SHSW-21": "2",
  "SHSW-25": "2.5",
  SHEM: "EM",
  "SHEM-3": "3EM",
  "SHIX3-1": "i3",
};

/** Bausteine von `app`: Wörter, Zahlen mit Einheit (`3EM`, `1PM`), Kürzel (`PM`, `S`), `G3` */
const APP_PART =
  /[A-Z][a-z]+|[A-Z]\d+(?=$|[A-Z])|\d+[A-Z]*?(?=$|[A-Z][a-z]|[A-Z]\d)|[A-Z]+?(?=$|[A-Z][a-z]|[A-Z]\d|\d)/g;

/** Klartext-Modell: `PlusPlugS` → „Shelly Plus Plug S“, Gen1 `SHEM-3` → „Shelly 3EM“ */
export function modelName(info: Pick<ShellyInfo, "gen" | "app">): string {
  const name = info.gen >= 2 ? splitApp(info.app) : (GEN1_MODELS[info.app] ?? info.app);
  return `Shelly ${name}`.trim().slice(0, MAX_MODEL);
}

function splitApp(app: string): string {
  const parts = app.match(APP_PART) ?? [];
  // Unbekannte Schreibweise: unverändert
  return parts.join("") === app ? parts.join(" ") : app;
}

function keysOf(status: Json, prefix: string): number {
  return Object.keys(status).filter((key) => new RegExp(`^${prefix}:\\d+$`).test(key)).length;
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function obj(value: unknown): Json {
  return typeof value === "object" && value !== null ? (value as Json) : {};
}
