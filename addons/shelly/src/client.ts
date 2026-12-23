// HTTP-Zugang zu Shelly-Geräten: `/shelly` (ohne Auth), Gen2+ über `/rpc` mit Digest-Auth,
// Gen1 über REST-Pfade mit Basic-Auth. Ablauf wie in evcc (`meter/shelly/connection.go`, MIT).
// Nie Passwort, Auth-Header oder Nonce loggen
import type { Logger } from "@voltgate/sdk/worker";
import { digestHeader, parseChallenge, type DigestChallenge } from "./digest.js";

export interface ShellyOptions {
  host: string;
  port: number;
  /** Benutzer für Gen1 (Gen2+ verlangt immer `admin`) */
  user: string;
  password: string;
  timeoutMs?: number;
  /** Debug-Zeilen zu Gerät und Anmeldung; ohne (Discovery) nichts */
  logger?: Logger;
}

/** Angaben aus `GET /shelly`, für Gen1 und Gen2+ vereinheitlicht */
export interface ShellyInfo {
  gen: number;
  id: string;
  mac: string;
  model: string;
  /** Gen2+: Produktname wie `PlugSG3`; Gen1: Typ wie `SHSW-PM` */
  app: string;
  fw: string;
  name: string | null;
  auth: boolean;
}

/**
 * `network`: nicht erreichbar, `auth`: Passwort fehlt oder falsch, `protection`: Schutzabschaltung
 * am Gerät (Nachricht ist ein i18n-Schlüssel), `protocol`: sonstiges
 */
export type ShellyErrorKind = "network" | "auth" | "protection" | "protocol";

export class ShellyError extends Error {
  override name = "ShellyError";

  constructor(
    readonly kind: ShellyErrorKind,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

const TIMEOUT_MS = 5_000;
const GEN2_USER = "admin";

type Json = Record<string, unknown>;

export class ShellyClient {
  private info: ShellyInfo | null = null;
  private challenge: DigestChallenge | null = null;
  private nc = 0;
  private requestId = 0;

  constructor(private readonly opts: ShellyOptions) {}

  /** `GET /shelly`; das Ergebnis bleibt für die Lebensdauer des Clients gespeichert */
  async deviceInfo(): Promise<ShellyInfo> {
    if (this.info) return this.info;
    this.info = parseInfo(await this.json(await this.send("GET", "/shelly")));
    const { gen, app, fw, auth } = this.info;
    this.opts.logger?.debug("shelly device", { gen, app, fw, auth });
    return this.info;
  }

  /** Gen2+: RPC-Aufruf; bei 401 einmal mit neuer Digest-Challenge wiederholen */
  async rpc<T = Json>(method: string, params: Json = {}): Promise<T> {
    const body = JSON.stringify({ id: ++this.requestId, method, params });
    let response = await this.send("POST", "/rpc", body, this.digest());
    if (response.status === 401) {
      this.challenge = parseChallenge(response.headers.get("www-authenticate"));
      this.nc = 0;
      this.opts.logger?.debug("shelly digest challenge", { method });
      if (!this.challenge || !this.opts.password) throw authError(method);
      response = await this.send("POST", "/rpc", body, this.digest());
    }
    if (response.status === 401) throw authError(method);
    return rpcResult<T>(method, await this.json(response));
  }

  /** Gen1: `GET <path>` mit Basic-Auth, sobald ein Passwort gesetzt ist */
  async get<T = Json>(path: string): Promise<T> {
    const response = await this.send("GET", path, undefined, this.basic());
    if (response.status === 401) throw authError(path);
    return (await this.json(response)) as T;
  }

  private digest(): string | undefined {
    if (!this.challenge) return undefined;
    const { password } = this.opts;
    const input = { method: "POST", uri: "/rpc", user: GEN2_USER, password };
    return digestHeader({ ...input, challenge: this.challenge, nc: ++this.nc });
  }

  private basic(): string | undefined {
    if (!this.opts.password) return undefined;
    const token = Buffer.from(`${this.opts.user}:${this.opts.password}`).toString("base64");
    return `Basic ${token}`;
  }

  private async send(method: string, path: string, body?: string, auth?: string) {
    const headers: Record<string, string> = body ? { "content-type": "application/json" } : {};
    if (auth) headers.authorization = auth;
    const signal = AbortSignal.timeout(this.opts.timeoutMs ?? TIMEOUT_MS);
    try {
      return await fetch(`${baseUrl(this.opts)}${path}`, { method, headers, body, signal });
    } catch (err) {
      throw new ShellyError("network", `${this.opts.host} not reachable (${reason(err)})`, {
        cause: err,
      });
    }
  }

  private async json(response: Response): Promise<Json> {
    if (!response.ok) throw new ShellyError("protocol", `HTTP ${response.status}`);
    const parsed: unknown = await response.json().catch((err: unknown) => {
      throw new ShellyError("protocol", `Response is not JSON (${reason(err)})`, { cause: err });
    });
    if (!isJson(parsed)) throw new ShellyError("protocol", "Response is not a JSON object");
    return parsed;
  }
}

export function baseUrl({ host, port }: Pick<ShellyOptions, "host" | "port">): string {
  const name = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `http://${name}${port === 80 ? "" : `:${port}`}`;
}

function rpcResult<T>(method: string, body: Json): T {
  if (isJson(body.error)) {
    const { code, message } = body.error;
    throw new ShellyError("protocol", `${method}: ${String(message)} (${String(code)})`);
  }
  return (body.result ?? {}) as T;
}

/** Gen2+ nennt `gen`; Gen1 nicht (Firmware wie `20230913-112003/v1.14.0-gcb84623`) */
export function parseInfo(raw: Json): ShellyInfo {
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  if (typeof raw.gen === "number") {
    const name = text(raw.name) || null;
    const base = { gen: raw.gen, id: text(raw.id), mac: text(raw.mac), model: text(raw.model) };
    return { ...base, app: text(raw.app), fw: text(raw.ver), name, auth: raw.auth_en === true };
  }
  const fw = /\/(v[\d.]+)/.exec(text(raw.fw))?.[1] ?? text(raw.fw);
  const mac = text(raw.mac);
  const type = text(raw.type);
  const id = `${type.toLowerCase()}-${mac.toLowerCase()}`;
  return { gen: 1, id, mac, model: type, app: type, fw, name: null, auth: raw.auth === true };
}

function authError(what: string): ShellyError {
  return new ShellyError("auth", `${what}: authentication failed (password?)`);
}

function isJson(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reason(err: unknown): string {
  if (err instanceof Error && err.cause instanceof Error) return err.cause.message;
  return err instanceof Error ? err.message : String(err);
}
