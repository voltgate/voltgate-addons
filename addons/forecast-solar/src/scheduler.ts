// Verteilt die Abfragen aller Dachflächen: Forecast.Solar begrenzt pro IP (ohne Key 12 pro Stunde).
// Zwischen zwei Abfragen liegt mindestens `period / (limit − 2)` (ohne Key 6 min, also höchstens
// 10 pro Stunde); jede Fläche wird höchstens stündlich neu abgefragt, die älteste zuerst. Meldet die
// API das Limit (Rest 0 oder HTTP 429), ruht der Scheduler bis `retry-at` bzw. einen Zeitraum lang.
import {
  changeLog,
  type ChangeLog,
  type Clock,
  type Logger,
  type TimerHandle,
} from "@voltgate/sdk/worker";
import { ForecastError, type RateLimit } from "./api.js";

/** Ohne Key: 3600 s / (12 − 2) */
export const DEFAULT_SPACING_MS = 6 * 60_000;
const MIN_SPACING_MS = 60_000;
export const REFRESH_MS = 60 * 60_000;
/** Nach einem Fehler (ohne Ratelimit) wird die Fläche nach 15 min erneut abgefragt */
export const RETRY_MS = 15 * 60_000;
const TICK_MS = 60_000;

/** Eine Abfrage; liefert das Ratelimit der Antwort und wirft bei einem Fehler */
export type PlaneJob = () => Promise<RateLimit | null>;

interface Entry {
  /** Id des Geräts (Dachfläche), fürs Log */
  id: string;
  job: PlaneJob;
  /** Frühester Zeitpunkt der nächsten Abfrage dieser Fläche */
  due: number;
}

export class RequestScheduler {
  private readonly entries = new Map<string, Entry>();
  private readonly timer: TimerHandle;
  private spacingMs = DEFAULT_SPACING_MS;
  private nextAllowed = 0;
  private busy = false;
  private readonly changes: ChangeLog;

  constructor(
    private readonly clock: Clock,
    private readonly logger: Logger,
  ) {
    this.timer = clock.setInterval(() => void this.tick(), TICK_MS);
    this.changes = changeLog(logger);
  }

  /** Neue Fläche; `due` = frühester Zeitpunkt der ersten Abfrage (Standard sofort) */
  add(id: string, job: PlaneJob, due = 0): void {
    this.entries.set(id, { id, job, due });
    void this.tick();
  }

  remove(id: string): void {
    this.entries.delete(id);
  }

  stop(): void {
    this.timer.cancel();
    this.entries.clear();
  }

  /** Startet die fälligste Abfrage, wenn Abstand und Ratelimit es erlauben */
  async tick(): Promise<void> {
    const now = this.clock.now();
    if (this.busy || now < this.nextAllowed) return;
    const next = this.mostDue(now);
    if (!next) return;
    this.busy = true;
    this.nextAllowed = now + this.spacingMs;
    try {
      await this.run(next, now);
    } finally {
      this.busy = false;
    }
  }

  private mostDue(now: number): Entry | undefined {
    const due = [...this.entries.values()].filter((entry) => entry.due <= now);
    return due.sort((a, b) => a.due - b.due)[0];
  }

  /** Fehlergrenze einer Abfrage: Fehler meldet die Fläche selbst (Status), hier zählt der Takt */
  private async run(entry: Entry, now: number): Promise<void> {
    this.logger.debug("forecast request", { plane: entry.id });
    try {
      const ratelimit = await entry.job();
      entry.due = now + REFRESH_MS;
      this.adapt(ratelimit, now);
    } catch (err) {
      entry.due = now + RETRY_MS;
      if (err instanceof ForecastError && err.ratelimit) this.pause(err.ratelimit, now);
    }
  }

  /** Abstand aus dem Limit der API; Rest 0 → Pause bis zum nächsten Zeitraum */
  private adapt(ratelimit: RateLimit | null, now: number): void {
    if (!ratelimit) return;
    const spare = Math.max(1, ratelimit.limit - 2);
    this.spacingMs = Math.max(MIN_SPACING_MS, Math.ceil((ratelimit.period * 1000) / spare));
    const { limit, remaining, period } = ratelimit;
    const fields = { limit, remaining, period, spacingMs: this.spacingMs };
    this.changes.debug("forecast rate limit", fields, { state: this.spacingMs });
    if (ratelimit.remaining === 0) this.pause(ratelimit, now);
  }

  private pause(ratelimit: RateLimit, now: number): void {
    const until = ratelimit.retryAt ?? now + ratelimit.period * 1000;
    this.nextAllowed = Math.max(this.nextAllowed, until);
    this.logger.warn("forecast.solar rate limit reached", { until: new Date(until).toISOString() });
  }
}
