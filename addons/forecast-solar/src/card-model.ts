// Daten der Prognosekarte: Summe aller Geräte mit `forecast.pv@1` (wie im Strategie-Abbild des Core)
import type { DatapointEntry } from "@voltgate/sdk/schema";
import { slotEnergy, sumSlots, type ValueSlot } from "@voltgate/sdk/view";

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
    .filter((entry) => entry.key === "slots" && Array.isArray(entry.value))
    .map((entry) => (entry.value as unknown[]).filter(isPowerSlot).map(toValueSlot));
  const remaining = usable
    .filter((entry) => entry.key === "remainingToday" && typeof entry.value === "number")
    .map((entry) => entry.value as number);
  return {
    slots: sumSlots(series),
    remainingToday: remaining.length > 0 ? remaining.reduce((a, b) => a + b, 0) : null,
  };
}

/** Slots des Folgetags (Ortszeit des Browsers) und dessen Energie [Wh] */
export function tomorrowOf(slots: ValueSlot[], now: number): { slots: ValueSlot[]; wh: number } {
  const start = new Date(now);
  start.setHours(24, 0, 0, 0);
  const end = new Date(start.getTime());
  end.setDate(end.getDate() + 1);
  const from = start.getTime();
  const to = end.getTime();
  return {
    slots: slots.filter((slot) => slot.start >= from && slot.end <= to),
    wh: slotEnergy(slots, from, to),
  };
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
