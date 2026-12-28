// HTTPS mit JSON zum LG ESS. Das ESS hat ein selbstsigniertes Zertifikat: Die Prüfung schaltet
// nur der eigene Agent dieses Geräts ab (`insecureTls`), nie global
import { Agent, request } from "node:https";

/** `network`: nicht erreichbar, `auth`: Passwort falsch, `model`: Antwort passt nicht zum Typ */
export type EssErrorKind = "network" | "auth" | "protocol" | "model" | "control";

export class EssError extends Error {
  override name = "EssError";

  constructor(
    readonly kind: EssErrorKind,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

export interface EssHttpOptions {
  host: string;
  port: number;
  insecureTls: boolean;
  timeoutMs?: number;
}

export interface EssResponse {
  status: number;
  body: unknown;
}

const TIMEOUT_MS = 8_000;

export class EssHttp {
  private readonly agent: Agent;

  constructor(private readonly opts: EssHttpOptions) {
    this.agent = new Agent({ keepAlive: true, rejectUnauthorized: !opts.insecureTls });
  }

  /** `limit` bricht zusätzlich zum Timeout der Anfrage ab (gemeinsames Limit einer Folge) */
  send(
    method: "PUT" | "POST",
    path: string,
    body: Record<string, unknown>,
    limit?: AbortSignal,
  ): Promise<EssResponse> {
    const { host } = this.opts;
    const signal = this.signal(limit);
    // Nach Ablauf des Limits gar nicht erst senden (ein Schreibbefehl käme sonst noch an)
    if (signal.aborted) return Promise.reject(networkError(host, new Error("timeout")));
    return this.exchange(method, path, JSON.stringify(body), signal).catch((err: Error) => {
      // Der Abbruch kann auch erst beim Lesen der Antwort eintreten
      throw networkError(host, signal.aborted ? new Error("timeout") : err);
    });
  }

  private exchange(
    method: string,
    path: string,
    payload: string,
    signal: AbortSignal,
  ): Promise<EssResponse> {
    const { host, port } = this.opts;
    const headers = { "content-type": "application/json", "content-length": payload.length };
    const options = { host, port, path, method, headers, agent: this.agent, signal };
    return new Promise((resolve, reject) => {
      const req = request(
        options,
        (res) =>
          void collect(res).then((text) => resolve(parsed(res.statusCode ?? 0, text)), reject),
      );
      req.on("error", reject);
      req.end(payload);
    });
  }

  /** Timeout für die ganze Anfrage samt Antwort, dazu das Limit der Folge */
  private signal(limit?: AbortSignal): AbortSignal {
    const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? TIMEOUT_MS);
    return limit ? AbortSignal.any([limit, timeout]) : timeout;
  }

  close(): void {
    this.agent.destroy();
  }
}

async function collect(stream: AsyncIterable<Buffer>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function parsed(status: number, text: string): EssResponse {
  try {
    return { status, body: text === "" ? null : (JSON.parse(text) as unknown) };
  } catch {
    // Kein JSON (z. B. Fehlerseite): der Text hilft bei der Fehlermeldung
    return { status, body: text.slice(0, 200) };
  }
}

function networkError(host: string, err: Error): EssError {
  return new EssError("network", `${host} not reachable (${err.message})`, { cause: err });
}
