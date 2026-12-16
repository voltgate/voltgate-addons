// Preise aus `priceInfo(resolution: QUARTER_HOURLY)`: 96 Viertelstunden pro Tag (92 bzw. 100 an
// Tagen mit Zeitumstellung). `total` ist der Endpreis je kWh in `currency` → ct/kWh
import { TibberError } from "./api.js";

export const PRICES_QUERY = `query Prices {
  viewer {
    homes {
      id
      timeZone
      currentSubscription {
        priceInfo(resolution: QUARTER_HOURLY) {
          today { total startsAt currency }
          tomorrow { total startsAt currency }
        }
      }
    }
  }
}`;

export interface TibberPrice {
  total: number | null;
  startsAt: string;
  currency: string;
}

export interface TibberHome {
  id: string;
  timeZone?: string | null;
  currentSubscription: {
    priceInfo: { today: TibberPrice[]; tomorrow: TibberPrice[] } | null;
  } | null;
}

export interface PriceSlot {
  start: number;
  end: number;
  /** ct/kWh */
  price: number;
}

export interface Prices {
  slots: PriceSlot[];
  currency: string;
  hasTomorrow: boolean;
  timeZone: string;
}

const QUARTER_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;

/** Wählt das Zuhause (`homeId` oder das erste mit Vertrag) */
export function selectHome(homes: TibberHome[], homeId?: string): TibberHome {
  const home = homeId
    ? homes.find((each) => each.id === homeId)
    : homes.find((each) => each.currentSubscription?.priceInfo);
  if (!home) {
    const what = homeId ? `Home ${homeId} not found` : "No home with an active subscription";
    throw new TibberError("api", what);
  }
  return home;
}

export function parsePrices(home: TibberHome): Prices {
  const info = home.currentSubscription?.priceInfo;
  if (!info) throw new TibberError("api", `Home ${home.id} has no price information`);
  const entries = [...info.today, ...info.tomorrow]
    .filter((entry) => typeof entry.total === "number")
    .map((entry) => ({ start: Date.parse(entry.startsAt), total: entry.total as number }))
    .filter((entry) => Number.isFinite(entry.start))
    .sort((a, b) => a.start - b.start);
  const slots = entries.map((entry, index) => ({
    start: entry.start,
    end: entry.start + slotLength(entries, index),
    price: Math.round(entry.total * 100 * 10_000) / 10_000,
  }));
  const currency = info.today[0]?.currency ?? info.tomorrow[0]?.currency ?? "EUR";
  const timeZone = home.timeZone || "Europe/Berlin";
  return { slots, currency, hasTomorrow: info.tomorrow.length > 0, timeZone };
}

/** Bis zum nächsten Eintrag (höchstens 1 h), sonst so lang wie der vorige Slot */
function slotLength(entries: { start: number }[], index: number): number {
  const next = entries[index + 1]?.start;
  const previous = entries[index - 1]?.start;
  const current = entries[index].start;
  const length =
    next !== undefined ? next - current : previous !== undefined ? current - previous : QUARTER_MS;
  return length > 0 && length <= HOUR_MS ? length : QUARTER_MS;
}

/** Stündlich; ab 13 Uhr (Zeitzone des Zuhauses) alle 15 min, bis die Preise für morgen da sind */
export function nextPollMs(now: number, prices: Pick<Prices, "hasTomorrow" | "timeZone">): number {
  if (prices.hasTomorrow) return HOUR_MS;
  return localHour(now, prices.timeZone) >= 13 ? QUARTER_MS : HOUR_MS;
}

export function localHour(ts: number, timeZone: string): number {
  const format = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "numeric", hourCycle: "h23" });
  return Number(format.format(ts));
}
