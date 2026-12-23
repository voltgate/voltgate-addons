// Kennung einer Verbindung (→ ADR-009): die MAC des Geräts in einer festen Schreibweise
import { failureLog, type DeviceContext, type Logger } from "@voltgate/sdk/worker";
import { ProtectionError } from "./readings.js";

/** Kleinbuchstaben, nur Hex-Ziffern (`AA:BB:…` und `aabb…` ergeben dasselbe); leer → `null` */
export function normalizeMac(mac: string | null): string | null {
  const value = mac?.toLowerCase().replace(/[^0-9a-f]/g, "") ?? "";
  return value === "" ? null : value.slice(0, 80);
}

/** Meldet die MAC, sobald eine Abfrage sie liefert (das SDK sendet nur Änderungen) */
export function reportMac(ctx: DeviceContext, mac: string | null): void {
  const identity = normalizeMac(mac);
  if (identity !== null) ctx.identity(identity);
}

/**
 * Abfrage mit Log der Schutzabschaltung: Beginn als `warn` mit den gemeldeten Werten, andere Werte
 * während der Abschaltung als `debug`, das Ende als `info`
 */
export function protectionLogged<T>(logger: Logger, read: () => Promise<T>): () => Promise<T> {
  const protection = failureLog(logger, "shelly protection", "shelly protection cleared");
  return async () => {
    try {
      const result = await read();
      protection.recovered();
      return result;
    } catch (err) {
      if (err instanceof ProtectionError) protection.failed(JSON.stringify(err.values));
      throw err;
    }
  };
}
