// Gerätetyp `forecast-solar-plane` (`forecast.pv@1`), eine Instanz pro Dachfläche. Ohne `lat`/`lon`
// in der Config gilt der Standort aus den System-Settings. Abfragen plant der `RequestScheduler`;
// zwischen zwei Abfragen meldet die Fläche alle 5 min `remainingToday` neu (aus dem letzten Stand).
// Den letzten Stand speichert sie im KV: Nach einem Neustart meldet sie ihn sofort wieder (sonst
// fehlten Flächen bis zu ihrer Abfrage, die der Scheduler im Abstand von Minuten verteilt) und fragt
// erst eine Stunde nach ihm neu ab.
import {
  endOfDay,
  failureLog,
  slotEnergy,
  type DeviceContext,
  type DeviceHandle,
  type FailureLog,
  type TestResult,
  type TimerHandle,
} from "@voltgate/sdk/worker";
import {
  estimateUrl,
  fetchEstimate,
  FORECAST_SOLAR_URL,
  ForecastError,
  valueSlots,
  type Estimate,
  type PlaneParams,
  type PowerSlot,
  type RateLimit,
} from "./api.js";
import { REFRESH_MS, type RequestScheduler } from "./scheduler.js";

/** Als Typ-Alias, damit er zu `SettingValues` passt */
export type PlaneConfig = {
  lat?: number;
  lon?: number;
  declination?: number;
  azimuth?: number;
  kwp: number;
  apiKey?: string;
  /** Nur für Tests: andere Adresse der API */
  apiUrl?: string;
};

const REPUBLISH_MS = 5 * 60_000;
/** Ohne neue Abfrage gilt der letzte Stand so lange (danach meldet der Core `stale`) */
export const KEEP_MS = 3 * 3_600_000;
/** KV-Schlüssel des letzten Stands: `forecast:<Geräte-Id>` */
export const CACHE_PREFIX = "forecast:";

interface Site {
  params: PlaneParams;
  timezone: string;
  /** Adresse der Abfrage ohne Key: ändert sie sich (Config, Standort), gilt der Stand nicht mehr */
  source: string;
}

/** Letzter Stand im KV (ohne Key der API) */
export interface CachedForecast {
  source: string;
  fetchedAt: number;
  slots: PowerSlot[];
}

export function planeDevice(
  ctx: DeviceContext,
  config: PlaneConfig,
  scheduler: () => RequestScheduler,
): DeviceHandle {
  const plane = new Plane(ctx, config);
  let timer: TimerHandle | null = null;
  return {
    start: async () => {
      scheduler().add(ctx.id, () => plane.refresh(), await plane.restore());
      timer = ctx.clock.setInterval(() => plane.republish(), REPUBLISH_MS);
    },
    stop: () => {
      scheduler().remove(ctx.id);
      timer?.cancel();
    },
    test: () => plane.test(),
  };
}

export class Plane {
  private slots: PowerSlot[] = [];
  private timezone = "UTC";
  private fetchedAt = 0;
  private readonly failures: FailureLog;

  constructor(
    private readonly ctx: DeviceContext,
    private readonly config: PlaneConfig,
  ) {
    this.failures = failureLog(ctx.logger, "forecast failed", "forecast reachable again");
  }

  /** Eine Abfrage (vom Scheduler); meldet den Status und wirft den Fehler weiter an den Scheduler */
  async refresh(): Promise<RateLimit | null> {
    let fetched: { estimate: Estimate; site: Site };
    try {
      fetched = await this.estimate();
    } catch (err) {
      this.report(err);
      throw err;
    }
    this.slots = fetched.estimate.slots;
    this.fetchedAt = this.ctx.clock.now();
    // Ohne `place` und URL: beide verraten den Standort
    this.ctx.logger.debug("forecast loaded", { slots: this.slots.length });
    this.republish();
    this.ok();
    await this.save(fetched.site.source);
    return fetched.estimate.ratelimit;
  }

  /**
   * Gespeicherten Stand übernehmen und melden, wenn er zu Config und Standort passt und höchstens
   * `KEEP_MS` alt ist. Liefert den Zeitpunkt der ersten Abfrage: eine Stunde nach dem Stand, ohne
   * ihn sofort (0). Fehler hier verhindern nur das Übernehmen.
   */
  async restore(): Promise<number> {
    try {
      const cached = await this.ctx.addon.kv.get<CachedForecast>(this.cacheKey());
      if (!cached) return 0;
      if (this.ctx.clock.now() - cached.fetchedAt > KEEP_MS) return this.discard("old");
      const site = await this.site();
      if (cached.source !== site.source) return this.discard("source");
      this.timezone = site.timezone;
      this.slots = cached.slots;
      this.fetchedAt = cached.fetchedAt;
      const ageMin = Math.round((this.ctx.clock.now() - cached.fetchedAt) / 60_000);
      this.ctx.logger.debug("forecast cache restored", { ageMin });
      this.republish();
      return cached.fetchedAt + REFRESH_MS;
    } catch (err) {
      this.ctx.logger.warn("forecast cache not restored", { error: messageOf(err) });
      return 0;
    }
  }

  /** Gespeicherter Stand passt nicht (zu alt, andere Config bzw. Standort): sofort abfragen */
  private discard(reason: "old" | "source"): number {
    this.ctx.logger.debug("forecast cache discarded", { reason });
    return 0;
  }

  /** Letzten Stand erneut melden (`remainingToday` sinkt im Lauf des Tages) */
  republish(): void {
    const now = this.ctx.clock.now();
    if (this.slots.length === 0 || now - this.fetchedAt > KEEP_MS) return;
    const remaining = slotEnergy(valueSlots(this.slots), now, endOfDay(now, this.timezone));
    const remainingToday = Math.round(remaining);
    this.ctx.publish("forecast.pv@1", { slots: this.slots, remainingToday });
  }

  async test(): Promise<TestResult> {
    try {
      const { estimate } = await this.estimate();
      const now = this.ctx.clock.now();
      const today = slotEnergy(valueSlots(estimate.slots), now, endOfDay(now, this.timezone));
      const params = { remaining: (today / 1000).toFixed(1), place: estimate.place ?? "?" };
      return { ok: true, message: { key: "forecast-solar.test.ok", params } };
    } catch (err) {
      const error = messageOf(err);
      const key = err instanceof ForecastError && err.pvgis ? "pvgis" : "failed";
      return { ok: false, message: { key: `forecast-solar.test.${key}`, params: { error } } };
    }
  }

  private async estimate(): Promise<{ estimate: Estimate; site: Site }> {
    const site = await this.site();
    this.timezone = site.timezone;
    const now = this.ctx.clock.now();
    const estimate = await fetchEstimate(site.params, this.base(), now, site.timezone);
    return { estimate, site };
  }

  /** Stand im KV sichern; scheitert das, fehlt er nur nach dem nächsten Neustart */
  private async save(source: string): Promise<void> {
    const cached: CachedForecast = { source, fetchedAt: this.fetchedAt, slots: this.slots };
    try {
      await this.ctx.addon.kv.set(this.cacheKey(), cached);
    } catch (err) {
      this.ctx.logger.warn("forecast cache not saved", { error: messageOf(err) });
    }
  }

  private cacheKey(): string {
    return `${CACHE_PREFIX}${this.ctx.id}`;
  }

  private base(): string {
    return this.config.apiUrl || FORECAST_SOLAR_URL;
  }

  /** Standort aus der Config, sonst aus den System-Settings */
  private async site(): Promise<Site> {
    const location = await this.ctx.addon.location();
    const lat = this.config.lat ?? location.lat;
    const lon = this.config.lon ?? location.lon;
    if (typeof lat !== "number" || typeof lon !== "number")
      throw new ForecastError("No location: set latitude/longitude here or in the system settings");
    const { declination = 30, azimuth = 0, kwp, apiKey } = this.config;
    const params = { lat, lon, declination, azimuth, kwp, apiKey: apiKey || undefined };
    const source = estimateUrl({ ...params, apiKey: undefined }, this.base());
    return { params, timezone: location.timezone, source };
  }

  private ok(): void {
    this.failures.recovered();
    this.ctx.status("ok");
  }

  /**
   * Log und Status ohne Koordinaten (die API nennt sie in manchen Fehlertexten): der Core schreibt
   * jeden Statuswechsel samt Text ins Log
   */
  private report(err: unknown): void {
    const message = withoutCoordinates(messageOf(err));
    this.failures.failed(message);
    this.ctx.status("error", message.slice(0, 500));
  }
}

/** Dezimalzahlen wie `52.52, 13.405` in Fehlertexten der API durch `…` ersetzen */
export function withoutCoordinates(text: string): string {
  return text.replace(/-?\d{1,3}\.\d+/g, "…");
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
