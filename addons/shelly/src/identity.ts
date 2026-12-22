// Kennung einer Verbindung (→ ADR-009): die MAC des Geräts in einer festen Schreibweise
import type { DeviceContext, Logger } from "@voltgate/sdk/worker";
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
 * Abfrage mit Log der Schutzabschaltung: die gemeldeten Werte einmal je Änderung, nach einer
 * Abfrage ohne Schutzabschaltung wieder neu
 */
export function protectionLogged<T>(logger: Logger, read: () => Promise<T>): () => Promise<T> {
  let logged: string | null = null;
  return async () => {
    try {
      const result = await read();
      logged = null;
      return result;
    } catch (err) {
      if (!(err instanceof ProtectionError)) throw err;
      const values = JSON.stringify(err.values);
      if (values !== logged) logger.warn("shelly protection", { values });
      logged = values;
      throw err;
    }
  };
}
