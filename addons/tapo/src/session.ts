// Gemeinsame Schnittstelle der Sitzungen (KLAP, TPAP)

export type ProtocolName = "KLAP" | "TPAP";

export interface SessionOptions {
  /** Host, bei abweichendem Port `host:port` */
  address: string;
  /** Tapo-Konto (nur KLAP; TPAP meldet sich als `admin` an) */
  email: string;
  password: string;
  timeoutMs: number;
  /** Zeit der Core-Uhr (Ablauf der Sitzung) */
  now: () => number;
}

export interface TapoSession {
  readonly protocol: ProtocolName;
  readonly expired: boolean;
  /** Verschlüsselte Anfrage; liefert die entschlüsselte JSON-Antwort */
  request(payload: unknown): Promise<Record<string, unknown>>;
}
