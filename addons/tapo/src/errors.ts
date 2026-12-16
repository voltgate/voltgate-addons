// Fehler der Übertragung zur Steckdose, gemeinsam für KLAP und TPAP

/**
 * `network`: keine Verbindung/Timeout, `forbidden`: Sitzung abgelehnt (HTTP 403, neu anmelden),
 * `auth`: Anmeldung abgelehnt (Passwort), `protocol`: alles andere
 */
export type TapoErrorKind = "network" | "forbidden" | "auth" | "protocol";

export class TapoTransportError extends Error {
  override name = "TapoTransportError";

  constructor(
    readonly kind: TapoErrorKind,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
