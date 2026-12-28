// Wartezeit nach abgelehnten Anmeldungen: Die Steckdose sperrt sich nach mehreren falschen Versuchen,
// und die Abfrage im Takt meldete sich sonst alle paar Sekunden mit demselben Passwort an
import type { Logger } from "@voltgate/sdk/worker";
import { TapoTransportError } from "./errors.js";

/** Wartezeit nach der ersten Ablehnung; jede weitere verdoppelt sie */
export const LOGIN_WAIT_MIN_MS = 30_000;
/** Höchste Wartezeit, auch sofort nach einer gemeldeten Sperre */
export const LOGIN_WAIT_MAX_MS = 15 * 60_000;

export class LoginGuard {
  private waitMs = 0;
  private blockedUntil = 0;
  private lastError: TapoTransportError | null = null;

  constructor(private readonly logger?: Logger) {}

  /** Wirft während der Wartezeit den letzten Anmeldefehler, ohne das Gerät zu fragen */
  check(now: number): void {
    if (this.lastError && now < this.blockedUntil) throw this.lastError;
  }

  /** Nur abgelehnte Anmeldungen zählen; nach Netzfehlern gibt es keine Wartezeit */
  failed(err: unknown, now: number): void {
    if (!(err instanceof TapoTransportError) || err.kind !== "auth") return;
    const doubled = Math.max(LOGIN_WAIT_MIN_MS, this.waitMs * 2);
    this.waitMs = err.locked ? LOGIN_WAIT_MAX_MS : Math.min(LOGIN_WAIT_MAX_MS, doubled);
    this.blockedUntil = now + this.waitMs;
    this.lastError = err;
    this.logger?.warn("tapo login paused", { retryMs: this.waitMs, locked: err.locked });
  }

  succeeded(): void {
    this.waitMs = 0;
    this.release();
  }

  /** Der nächste Versuch darf sofort; scheitert er, verlängert sich die Wartezeit weiter */
  release(): void {
    this.blockedUntil = 0;
    this.lastError = null;
  }
}
