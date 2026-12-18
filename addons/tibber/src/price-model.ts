// Daten der Preiskarte: Slots aus tariff.prices@1, aktueller Slot, Stundenmittel eines Tages und
// günstigste Stunde; Tage in der Zeitzone der Anlage
import type { DatapointEntry } from "@voltgate/sdk/schema";
import { addDays, dayOf, startOfDay } from "@voltgate/sdk/view";

const HOUR_MS = 3_600_000;

export interface PriceSlot {
  start: number;
  end: number;
  price: number;
}

/** Mittlerer Preis einer Stunde, `null` ohne Slots */
export interface HourPrice {
  start: number;
  end: number;
  price: number | null;
}

function isSlot(value: unknown): value is PriceSlot {
  const slot = value as PriceSlot | null;
  return (
    typeof slot?.start === "number" &&
    typeof slot.end === "number" &&
    typeof slot.price === "number"
  );
}

/** Datenpunkte zusammenführen (Snapshot, danach nur Änderungen) */
export function mergeEntries(previous: DatapointEntry[] | undefined, payload: unknown) {
  const incoming = (payload as { datapoints?: DatapointEntry[] } | null)?.datapoints ?? [];
  const merged = new Map((previous ?? []).map((entry) => [`${entry.device}/${entry.key}`, entry]));
  for (const entry of incoming) merged.set(`${entry.device}/${entry.key}`, entry);
  return [...merged.values()];
}

/** Slots und Währung des ersten Geräts mit Preisen */
export function pricesOf(entries: DatapointEntry[]): { slots: PriceSlot[]; currency: string } {
  const slots = entries.find((entry) => entry.key === "slots" && Array.isArray(entry.value));
  const currency = entries.find((e) => e.key === "currency" && e.device === slots?.device);
  const list = Array.isArray(slots?.value) ? slots.value.filter(isSlot) : [];
  return { slots: list, currency: typeof currency?.value === "string" ? currency.value : "EUR" };
}

export function currentSlot(slots: PriceSlot[], ts: number | null): PriceSlot | null {
  if (ts === null) return null;
  return slots.find((slot) => slot.start <= ts && ts < slot.end) ?? null;
}

/** Stundenmittel des Tages `day` (`YYYY-MM-DD`), 24 Stunden bzw. 23/25 bei Zeitumstellung */
export function hourlyOf(slots: PriceSlot[], day: string, tz: string): HourPrice[] {
  const from = startOfDay(day, tz);
  const count = Math.round((startOfDay(addDays(day, 1), tz) - from) / HOUR_MS);
  return Array.from({ length: count }, (_, i) => {
    const start = from + i * HOUR_MS;
    const end = start + HOUR_MS;
    const inHour = slots.filter((slot) => slot.start >= start && slot.start < end);
    return { start, end, price: mean(inHour.map((slot) => slot.price)) };
  });
}

/** Index der günstigsten Stunde ab `fromHour` (bei Gleichstand die frühere), `null` ohne Preise */
export function cheapestHour(hourly: HourPrice[], fromHour: number): number | null {
  let best: number | null = null;
  for (let i = Math.max(0, fromHour); i < hourly.length; i += 1) {
    const price = hourly[i]?.price ?? null;
    if (price !== null && (best === null || price < (hourly[best]?.price ?? Infinity))) best = i;
  }
  return best;
}

/** Niedrigster Preis von morgen, `null` solange Tibber ihn nicht veröffentlicht hat */
export function tomorrowMin(slots: PriceSlot[], now: number, tz: string): number | null {
  const day = addDays(dayOf(now, tz), 1);
  const from = startOfDay(day, tz);
  const to = startOfDay(addDays(day, 1), tz);
  const prices = slots.filter((s) => s.start >= from && s.start < to).map((s) => s.price);
  return prices.length > 0 ? Math.min(...prices) : null;
}

/** Günstig heißt: unter dem Mittel des Tages */
export function isCheap(value: number | null, dayMean: number | null): boolean {
  return value !== null && dayMean !== null && value < dayMean;
}

export function mean(values: readonly (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length > 0 ? known.reduce((a, b) => a + b, 0) / known.length : null;
}

export function formatPrice(price: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  }).format(price);
}
