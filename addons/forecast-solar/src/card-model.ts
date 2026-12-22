// Daten der Prognosekarte: Summe aller Geräte mit `forecast.pv@1` (wie im Strategie-Abbild des Core),
// Tagesgrenzen in der Zeitzone der Anlage, Ist-Werte aus der Historie (`pv.power`, 15 Minuten),
// Dachflächen ohne Prognose aus der Geräteliste
import type { DatapointEntry, DeviceInfo, SeriesPoint } from "@voltgate/sdk/schema";
import {
  addDays,
  dayOf,
  slotEnergy,
  startOfDay,
  sumSlots,
  type ValueSlot,
} from "@voltgate/sdk/view";

const QUARTER_MS = 15 * 60_000;

export interface CardForecast {
  slots: ValueSlot[];
  /** Rest heute [Wh] (Summe der Geräte), `null` ohne Wert */
  remainingToday: number | null;
}

/** Neue Datenpunkte (`datapoints`) über die bisherigen legen, je Gerät und Schlüssel */
export function mergeEntries(previous: DatapointEntry[] | undefined, payload: unknown) {
  const incoming = (payload as { datapoints?: DatapointEntry[] } | null)?.datapoints ?? [];
  const merged = new Map((previous ?? []).map((entry) => [`${entry.device}/${entry.key}`, entry]));
  for (const entry of incoming) merged.set(`${entry.device}/${entry.key}`, entry);
  return [...merged.values()];
}

export function forecastOf(entries: DatapointEntry[]): CardForecast {
  const usable = entries.filter((entry) => entry.quality !== "error");
  const series = usable
    .filter(isSlotsEntry)
    .map((entry) => (entry.value as unknown[]).filter(isPowerSlot).map(toValueSlot));
  const remaining = usable
    .filter((entry) => entry.key === "remainingToday" && typeof entry.value === "number")
    .map((entry) => entry.value as number);
  return {
    slots: sumSlots(series),
    remainingToday: remaining.length > 0 ? remaining.reduce((a, b) => a + b, 0) : null,
  };
}

/** Gerätetyp der Dachflächen dieses Addons */
export const PLANE_TYPE = "forecast-solar-plane";

/**
 * Dachflächen ohne nutzbare Prognose. `failed`: Mindestens eine davon meldet einen Fehler (sonst
 * wartet sie nur auf ihre erste Abfrage).
 */
export interface Coverage {
  total: number;
  missing: number;
  failed: boolean;
}

/**
 * Aktive Dachflächen des Addons gegen die Datenpunkte. Die Flächen kommen aus der Geräteliste: Nach
 * einer Änderung der Fläche verwirft der Core ihre Datenpunkte, ohne neue Prognose fehlt sie dort.
 */
export function coverageOf(
  devices: readonly Pick<DeviceInfo, "id" | "addon" | "type" | "enabled" | "status">[],
  addon: string,
  entries: readonly DatapointEntry[],
): Coverage {
  const planes = devices.filter((d) => d.addon === addon && d.type === PLANE_TYPE && d.enabled);
  const usable = entries.filter((entry) => entry.quality !== "error" && isSlotsEntry(entry));
  const withData = new Set(usable.map((entry) => entry.device));
  const missing = planes.filter((plane) => !withData.has(plane.id));
  const failed = missing.some((plane) => plane.status.state !== "ok");
  return { total: planes.length, missing: missing.length, failed };
}

/** Beginn und Ende des Tages von `now` (+ `offset` Tage) in der Zeitzone `tz` [ms] */
export function dayRange(now: number, tz: string, offset = 0): { from: number; to: number } {
  const day = addDays(dayOf(now, tz), offset);
  return { from: startOfDay(day, tz), to: startOfDay(addDays(day, 1), tz) };
}

/** Prognose für den ganzen heutigen Tag [Wh] */
export function todayTotal(slots: ValueSlot[], now: number, tz: string): number {
  const { from, to } = dayRange(now, tz);
  return slotEnergy(slots, from, to);
}

/** Prognose von heute 00:00 bis jetzt [Wh], Bezug für die Abweichung */
export function forecastUntil(slots: ValueSlot[], now: number, tz: string): number {
  return slotEnergy(slots, dayRange(now, tz).from, now);
}

/** Prognose für morgen [Wh] */
export function tomorrowTotal(slots: ValueSlot[], now: number, tz: string): number {
  const { from, to } = dayRange(now, tz, 1);
  return slotEnergy(slots, from, to);
}

/** Erzeugung bisher [Wh]: Summe `energy` der 15-Minuten-Punkte, `null` ohne Werte */
export function actualOf(points: readonly SeriesPoint[]): number | null {
  const values = points.map((point) => point.energy).filter((wh): wh is number => wh !== null);
  return values.length > 0 ? values.reduce((a, b) => a + b, 0) : null;
}

/** Ist-Leistung als Slots für das Diagramm (Mittelwert je Viertelstunde) */
export function actualSlots(points: readonly SeriesPoint[]): ValueSlot[] {
  return points
    .filter((point) => point.avg !== null)
    .map((point) => ({ start: point.ts, end: point.ts + QUARTER_MS, value: point.avg ?? 0 }));
}

/** Slot, der den Zeitpunkt `ts` enthält, `null` ohne */
export function slotAt(slots: readonly ValueSlot[], ts: number): ValueSlot | null {
  return slots.find((slot) => slot.start <= ts && ts < slot.end) ?? null;
}

/** Abweichung des Ist von der Prognose in ganzen Prozent, `null` ohne Prognose */
export function deviation(actual: number, expected: number): number | null {
  if (!(expected > 0)) return null;
  return Math.round((actual / expected - 1) * 100);
}

function isSlotsEntry(entry: DatapointEntry): boolean {
  return entry.key === "slots" && Array.isArray(entry.value);
}

function isPowerSlot(value: unknown): value is { start: number; end: number; power: number } {
  const slot = value as Record<string, unknown> | null;
  return (
    typeof slot?.start === "number" &&
    typeof slot.end === "number" &&
    typeof slot.power === "number"
  );
}

function toValueSlot(slot: { start: number; end: number; power: number }): ValueSlot {
  return { start: slot.start, end: slot.end, value: slot.power };
}
