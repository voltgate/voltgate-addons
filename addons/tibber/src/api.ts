// Tibber GraphQL-API (`https://api.tibber.com/v1-beta/gql`) mit persönlichem Token als Bearer
export const TIBBER_API_URL = "https://api.tibber.com/v1-beta/gql";
/** Tibber verlangt einen aussagekräftigen User-Agent */
export const USER_AGENT = "voltgate-tibber/1.0";

/** `auth`: Token ungültig, `api`: GraphQL-Fehler, `network`: nicht erreichbar */
export type TibberErrorKind = "auth" | "api" | "network" | "protocol";

export class TibberError extends Error {
  override name = "TibberError";

  constructor(
    readonly kind: TibberErrorKind,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export interface TibberApiOptions {
  token: string;
  url?: string;
  timeoutMs?: number;
}

const TIMEOUT_MS = 15_000;

export class TibberApi {
  constructor(private readonly opts: TibberApiOptions) {}

  async query<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const response = await this.post(JSON.stringify({ query, variables }));
    if (response.status === 401 || response.status === 403)
      throw new TibberError("auth", `Token rejected (HTTP ${response.status})`);
    const body = (await response.json().catch(() => null)) as {
      data?: T;
      errors?: { message?: string }[];
    } | null;
    if (body?.errors?.length) throw apiError(body.errors);
    if (!response.ok || !body?.data)
      throw new TibberError("protocol", `HTTP ${response.status} without data`);
    return body.data;
  }

  private async post(body: string): Promise<Response> {
    const headers = {
      authorization: `Bearer ${this.opts.token}`,
      "content-type": "application/json",
      "user-agent": USER_AGENT,
    };
    const signal = AbortSignal.timeout(this.opts.timeoutMs ?? TIMEOUT_MS);
    try {
      return await fetch(this.opts.url ?? TIBBER_API_URL, {
        method: "POST",
        headers,
        body,
        signal,
      });
    } catch (err) {
      const reason = err instanceof Error && err.cause instanceof Error ? err.cause : err;
      const message = reason instanceof Error ? reason.message : String(reason);
      throw new TibberError("network", `Tibber API not reachable (${message})`, { cause: err });
    }
  }
}

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;

/** Text von Tibber ohne Home-IDs (UUID): Er landet im Gerätestatus und im Log */
export function withoutIds(text: string): string {
  return text.replace(UUID, "…");
}

function apiError(errors: { message?: string }[]): TibberError {
  const text = errors.map((error) => error.message ?? "?").join("; ");
  const kind = /unauthori[sz]ed|invalid token|no valid access token/i.test(text) ? "auth" : "api";
  return new TibberError(kind, `Tibber: ${withoutIds(text)}`);
}
