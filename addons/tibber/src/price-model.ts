// Daten der Preiskarte: Slots aus tariff.prices@1, aktueller Slot, Gruppen je Tag
import type { DatapointEntry } from "@voltgate/sdk/schema";

export interface PriceSlot {
  start: number;
  end: number;
  price: number;
}

export interface PriceDay {
  /** Datum `YYYY-MM-DD` in der Zeitzone des Browsers */
  day: string;
  slots: PriceSlot[];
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

export function dayKey(ts: number): string {
  const date = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Slots nach Tag gruppiert, höchstens zwei Tage (heute und morgen) */
export function groupByDay(slots: PriceSlot[]): PriceDay[] {
  const days = new Map<string, PriceSlot[]>();
  for (const slot of slots) {
    const key = dayKey(slot.start);
    days.set(key, [...(days.get(key) ?? []), slot]);
  }
  return [...days.entries()].slice(0, 2).map(([day, list]) => ({ day, slots: list }));
}

export function formatPrice(price: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  }).format(price);
}

export function formatTime(ts: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(ts);
}
