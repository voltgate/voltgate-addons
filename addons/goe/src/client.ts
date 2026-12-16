// Lokale HTTP-API v2 der go-eCharger nach der offiziellen Doku (goecharger/go-eCharger-API-v2):
// `GET /api/status?filter=…` liest, `GET /api/set?<key>=<json>` schreibt
export interface GoeOptions {
  host: string;
  port: number;
  timeoutMs?: number;
}

/** `network`: nicht erreichbar, `api`: HTTP-API v2 aus (404), `rejected`: Wert abgelehnt */
export type GoeErrorKind = "network" | "api" | "protocol" | "rejected";

export class GoeError extends Error {
  override name = "GoeError";

  constructor(
    readonly kind: GoeErrorKind,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export type GoeStatus = Record<string, unknown>;

const TIMEOUT_MS = 5_000;

export class GoeClient {
  constructor(private readonly opts: GoeOptions) {}

  /** Liest die genannten Schlüssel; fehlende Schlüssel kennt die Firmware nicht */
  async status(keys: readonly string[]): Promise<GoeStatus> {
    return this.get(`/api/status?filter=${keys.join(",")}`);
  }

  /** Setzt Werte (JSON-kodiert); die Antwort nennt je Schlüssel `true` oder eine Fehlermeldung */
  async set(values: Record<string, unknown>): Promise<void> {
    const query = Object.entries(values)
      .map(([key, value]) => `${key}=${encodeURIComponent(JSON.stringify(value))}`)
      .join("&");
    const answer = await this.get(`/api/set?${query}`);
    for (const key of Object.keys(values)) {
      if (answer[key] !== true) throw rejected(key, answer[key]);
    }
  }

  private async get(path: string): Promise<GoeStatus> {
    const response = await this.send(path);
    const text = await response.text();
    if (response.status === 404) throw new GoeError("api", `${path}: HTTP 404 (HTTP API v2 off?)`);
    const body = parseJson(text);
    if (!response.ok) {
      const detail = body ? JSON.stringify(body) : text.slice(0, 200);
      throw new GoeError("protocol", `HTTP ${response.status}: ${detail}`);
    }
    if (!body) throw new GoeError("protocol", "Response is not a JSON object");
    return body;
  }

  private async send(path: string): Promise<Response> {
    const signal = AbortSignal.timeout(this.opts.timeoutMs ?? TIMEOUT_MS);
    try {
      return await fetch(`${baseUrl(this.opts)}${path}`, { signal });
    } catch (err) {
      const reason = err instanceof Error && err.cause instanceof Error ? err.cause : err;
      const message = reason instanceof Error ? reason.message : String(reason);
      throw new GoeError("network", `${this.opts.host} not reachable (${message})`, { cause: err });
    }
  }
}

export function baseUrl({ host, port }: Pick<GoeOptions, "host" | "port">): string {
  const name = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `http://${name}${port === 80 ? "" : `:${port}`}`;
}

function rejected(key: string, answer: unknown): GoeError {
  const reason = typeof answer === "string" ? answer : "no answer";
  return new GoeError("rejected", `go-e rejected ${key}: ${reason}`);
}

function parseJson(text: string): GoeStatus | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as GoeStatus)
      : null;
  } catch {
    // Kein JSON: der Aufrufer meldet die Antwort als Protokollfehler
    return null;
  }
}
