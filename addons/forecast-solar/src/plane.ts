// Gerätetyp `forecast-solar-plane` (`forecast.pv@1`), eine Instanz pro Dachfläche. Ohne `lat`/`lon`
// in der Config gilt der Standort aus den System-Settings. Abfragen plant der `RequestScheduler`;
// zwischen zwei Abfragen meldet die Fläche alle 5 min `remainingToday` neu (aus dem letzten Stand).
import {
  endOfDay,
  slotEnergy,
  type DeviceContext,
  type DeviceHandle,
  type TestResult,
  type TimerHandle,
} from "@voltgate/sdk/worker";
import {
  fetchEstimate,
  FORECAST_SOLAR_URL,
  ForecastError,
  valueSlots,
  type Estimate,
  type PlaneParams,
  type PowerSlot,
  type RateLimit,
} from "./api.js";
import type { RequestScheduler } from "./scheduler.js";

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
const KEEP_MS = 3 * 3_600_000;

interface Site {
  params: PlaneParams;
  timezone: string;
}

export function planeDevice(
  ctx: DeviceContext,
  config: PlaneConfig,
  scheduler: () => RequestScheduler,
): DeviceHandle {
  const plane = new Plane(ctx, config);
  let timer: TimerHandle | null = null;
  return {
    start: () => {
      scheduler().add(ctx.id, () => plane.refresh());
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
  private failing = false;

  constructor(
    private readonly ctx: DeviceContext,
    private readonly config: PlaneConfig,
  ) {}

  /** Eine Abfrage (vom Scheduler); meldet den Status und wirft den Fehler weiter an den Scheduler */
  async refresh(): Promise<RateLimit | null> {
    try {
      const estimate = await this.estimate();
      this.slots = estimate.slots;
      this.fetchedAt = this.ctx.clock.now();
      this.republish();
      this.ok();
      return estimate.ratelimit;
    } catch (err) {
      this.report(err);
      throw err;
    }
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
      const estimate = await this.estimate();
      const now = this.ctx.clock.now();
      const today = slotEnergy(valueSlots(estimate.slots), now, endOfDay(now, this.timezone));
      const params = { remaining: (today / 1000).toFixed(1), place: estimate.place ?? "?" };
      return { ok: true, message: { key: "forecast-solar.test.ok", params } };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      return { ok: false, message: { key: "forecast-solar.test.failed", params: { error } } };
    }
  }

  private async estimate(): Promise<Estimate> {
    const site = await this.site();
    this.timezone = site.timezone;
    const base = this.config.apiUrl || FORECAST_SOLAR_URL;
    return fetchEstimate(site.params, base, this.ctx.clock.now(), site.timezone);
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
    return { params, timezone: location.timezone };
  }

  private ok(): void {
    if (this.failing) this.ctx.logger.info("forecast reachable again");
    this.failing = false;
    this.ctx.status("ok");
  }

  private report(err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    if (!this.failing) this.ctx.logger.warn("forecast failed", { error: message });
    this.failing = true;
    this.ctx.status("error", message.slice(0, 500));
  }
}
