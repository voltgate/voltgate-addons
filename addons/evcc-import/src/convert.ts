// Umrechnung evcc → voltgate: kWh → Wh, Vorzeichen (Speicher: evcc `energy` = Laden, voltgate positiv =
// Entladen), Zeiten des SQLite-Treibers (Text mit Zone) und Dauer in ns
import type { ImportSession } from "@voltgate/sdk/worker";
import type { TargetKind } from "./types.js";

const WH_PER_KWH = 1000;
const NS_PER_MS = 1_000_000;
/** Vor 1971: die Nullzeit von Go (`0001-01-01`) bzw. kein Wert */
const MIN_TIME = Date.UTC(1971, 0, 1);

/** Netto-Energie eines Slots [Wh] mit dem Vorzeichen der voltgate-Messreihe */
export function quarterEnergy(kind: TargetKind, energy: number, ret: number): number {
  const net = kind === "battery" ? ret - energy : energy - ret;
  return round(net * WH_PER_KWH);
}

/** Tagesenergie [Wh] in voltgate-Richtung: Bezug/Erzeugung/Entladen/Verbrauch bzw. Abgabe/Laden */
export function dayEnergy(kind: TargetKind, energy: number, ret: number) {
  const [positive, negative] = kind === "battery" ? [ret, energy] : [energy, ret];
  return {
    importWh: round(Math.max(0, positive) * WH_PER_KWH),
    exportWh: round(Math.max(0, negative) * WH_PER_KWH),
  };
}

const TIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d+))?\s*(Z|[+-]\d{2}:?\d{2})?/;

/** `2026-03-01 10:05:12.123456789+01:00` (oder Unix-Sekunden) → ms; Nullzeit → `null` */
export function parseEvccTime(value: unknown): number | null {
  if (typeof value === "number") return value * 1000 >= MIN_TIME ? value * 1000 : null;
  const match = typeof value === "string" ? TIME.exec(value) : null;
  if (!match) return null;
  const [, day, time, fraction = "0", zone = "Z"] = match;
  const ms = fraction.padEnd(3, "0").slice(0, 3);
  const ts = Date.parse(`${day}T${time}.${ms}${zone.length === 5 ? withColon(zone) : zone}`);
  return Number.isNaN(ts) || ts < MIN_TIME ? null : ts;
}

const withColon = (zone: string) => `${zone.slice(0, 3)}:${zone.slice(3)}`;

/** Zeile der Tabelle `sessions` (Spalten laut core/session/session.go) */
export interface EvccSession {
  id: number;
  created: unknown;
  finished: unknown;
  loadpoint: string;
  charged_kwh: number | null;
  charge_duration: number | null;
  solar_percentage: number | null;
  price: number | null;
}

/** Sitzung für `history.import`; ohne Beginn oder Ende `null` */
export function sessionOf(row: EvccSession, consumer: string): ImportSession | null {
  const start = parseEvccTime(row.created);
  if (start === null) return null;
  const end = parseEvccTime(row.finished) ?? endFromDuration(start, row.charge_duration);
  if (end === null || end < start) return null;
  const energy = round(Math.max(0, row.charged_kwh ?? 0) * WH_PER_KWH);
  const share = Math.min(100, Math.max(0, row.solar_percentage ?? 0)) / 100;
  const cost = row.price !== null && row.price >= 0 ? row.price : null;
  return { id: String(row.id), consumer, start, end, energy, solar: round(energy * share), cost };
}

/** evcc speichert `charge_duration` als `time.Duration` (ns) */
function endFromDuration(start: number, ns: number | null): number | null {
  return ns !== null && ns > 0 ? start + Math.round(ns / NS_PER_MS) : null;
}

const round = (value: number) => Math.round(value * 1000) / 1000;
