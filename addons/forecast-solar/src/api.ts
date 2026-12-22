// Forecast.Solar (`https://api.forecast.solar`): Schätzung einer Dachfläche über
// `GET /estimate/:lat/:lon/:dec/:az/:kwp` (mit Key `/:key/estimate/…`). Zeitangaben der Antwort sind
// Ortszeit des Standorts (`message.info.timezone`); `ratelimit` nennt Zeitraum, Limit und Rest.
import { addDays, atLocalTime, dayOf, startOfDay, type ValueSlot } from "@voltgate/sdk/worker";

export const FORECAST_SOLAR_URL = "https://api.forecast.solar";
const TIMEOUT_MS = 15_000;
const HOUR_MS = 3_600_000;

export interface PlaneParams {
  lat: number;
  lon: number;
  /** Neigung 0 (waagerecht) … 90 (senkrecht) */
  declination: number;
  /** Ausrichtung −180…180, 0 = Süd, −90 = Ost, 90 = West */
  azimuth: number;
  kwp: number;
  apiKey?: string;
}

/** Ratelimit der Antwort; `retryAt` nur bei HTTP 429 */
export interface RateLimit {
  period: number;
  limit: number;
  remaining: number | null;
  retryAt: number | null;
}

/** Slot der Capability `forecast.pv@1` (`power` in W, Mittel der Stunde) */
export interface PowerSlot {
  start: number;
  end: number;
  power: number;
}

export interface Estimate {
  slots: PowerSlot[];
  place: string | null;
  ratelimit: RateLimit | null;
}

/** Code von Forecast.Solar, wenn PVGIS für den Standort keine Daten liefert */
export const PVGIS_CODE = 601;

/**
 * `ratelimit`: Limit erreicht (HTTP 429), sagt, wann es wieder geht. `pvgis`: Forecast.Solar bekommt
 * von PVGIS keine Daten. Das passiert für neue Werte von Neigung und Ausrichtung, solange PVGIS nicht
 * erreichbar ist (bekannte Werte kommen aus dem Cache von Forecast.Solar), und dauerhaft für
 * Standorte außerhalb von PVGIS.
 */
export class ForecastError extends Error {
  override name = "ForecastError";

  constructor(
    message: string,
    readonly ratelimit: RateLimit | null = null,
    readonly pvgis = false,
  ) {
    super(message);
  }
}

/** Zahl ohne überflüssige Stellen (4 Nachkommastellen reichen für ~10 m) */
const num = (value: number) => String(Number(value.toFixed(4)));

export function estimateUrl(plane: PlaneParams, base = FORECAST_SOLAR_URL): string {
  const key = plane.apiKey ? `/${encodeURIComponent(plane.apiKey)}` : "";
  const path = [plane.lat, plane.lon, plane.declination, plane.azimuth, plane.kwp].map(num);
  return `${base.replace(/\/+$/, "")}${key}/estimate/${path.join("/")}`;
}

/** Fragt die Schätzung ab; wirft `ForecastError` mit Text der API */
export async function fetchEstimate(
  plane: PlaneParams,
  base: string,
  now: number,
  timezone: string,
): Promise<Estimate> {
  const response = await request(estimateUrl(plane, base));
  const body = (await response.json().catch(() => null)) as ForecastBody | null;
  if (!response.ok) throw errorOf(response.status, body);
  return parseEstimate(body, now, timezone);
}

/** Fehler aus einer Antwort ohne Erfolg, mit Text der API */
function errorOf(status: number, body: ForecastBody | null): ForecastError {
  const text = body?.message?.text || `HTTP ${status}`;
  if (body?.message?.code === PVGIS_CODE || /PVGIS/i.test(text)) {
    return new ForecastError(`Forecast.Solar: no PVGIS data, retrying (${text})`, null, true);
  }
  const ratelimit = status === 429 ? rateLimitOf(body?.message?.ratelimit) : null;
  return new ForecastError(`Forecast.Solar: ${text}`, ratelimit);
}

async function request(url: string): Promise<Response> {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const reason = err instanceof Error && err.cause instanceof Error ? err.cause : err;
    const message = reason instanceof Error ? reason.message : String(reason);
    throw new ForecastError(`Forecast.Solar not reachable (${message})`);
  }
}

interface ForecastBody {
  result?: { watt_hours_period?: Record<string, number> } | null;
  message?: {
    code?: number;
    text?: string;
    info?: { timezone?: string; place?: string };
    ratelimit?: Record<string, unknown>;
  };
}

/**
 * Stundenslots von heute 00:00 bis übermorgen 00:00 (Zeitzone des Standorts). `watt_hours_period`
 * nennt die Energie bis zum Zeitpunkt; sie zählt zur Stunde, in der der Abschnitt endet.
 */
export function parseEstimate(body: unknown, now: number, fallbackTimezone: string): Estimate {
  const data = body as ForecastBody | null;
  const periods = data?.result?.watt_hours_period;
  if (!periods || typeof periods !== "object") throw new ForecastError("Forecast.Solar: no result");
  const timezone = data?.message?.info?.timezone || fallbackTimezone;
  const slots = emptyHours(now, timezone);
  for (const [time, wh] of Object.entries(periods)) {
    const ts = parseLocal(time, timezone);
    const bucket = ts === null ? -1 : Math.floor((ts - 1) / HOUR_MS) * HOUR_MS;
    const slot = slots.find((s) => s.start === bucket);
    if (slot && typeof wh === "number") slot.power += wh;
  }
  const place = data?.message?.info?.place ?? null;
  return { slots, place, ratelimit: rateLimitOf(data?.message?.ratelimit) };
}

function emptyHours(now: number, timezone: string): PowerSlot[] {
  const today = dayOf(now, timezone);
  const end = startOfDay(addDays(today, 2), timezone);
  const slots: PowerSlot[] = [];
  for (let start = startOfDay(today, timezone); start < end; start += HOUR_MS) {
    slots.push({ start, end: start + HOUR_MS, power: 0 });
  }
  return slots;
}

/** `YYYY-MM-DD HH:MM[:SS]` in der Zeitzone, sonst `null` */
function parseLocal(text: string, timezone: string): number | null {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return atLocalTime(match[1], minutes, timezone) + Number(match[4] ?? 0) * 1000;
}

function rateLimitOf(raw: Record<string, unknown> | undefined): RateLimit | null {
  const period = raw?.period;
  const limit = raw?.limit;
  if (typeof period !== "number" || typeof limit !== "number") return null;
  const remaining = typeof raw?.remaining === "number" ? raw.remaining : null;
  const retry = typeof raw?.["retry-at"] === "string" ? Date.parse(raw["retry-at"]) : NaN;
  return { period, limit, remaining, retryAt: Number.isNaN(retry) ? null : retry };
}

/** Slots für `slotEnergy` (`power` → `value`) */
export function valueSlots(slots: readonly PowerSlot[]): ValueSlot[] {
  return slots.map(({ start, end, power }) => ({ start, end, value: power }));
}
