// HTTP-Fake eines Shelly-Geräts für Tests und E2E: Gen1 (REST, Basic-Auth) und Gen2 (RPC,
// Digest-Auth SHA-256 nach RFC 7616, unabhängig von src/digest.ts geprüft). Die MAC steht in jedem
// Status (`sys.mac` bzw. `mac`); `errors` bildet Schutzabschaltungen nach
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeShellyOptions {
  gen: 1 | 2;
  /** Mit Passwort verlangt das Gerät Anmeldung (Gen2: Benutzer `admin`) */
  password?: string;
  /** `switch` (Plug mit Messung) oder `em` (Pro 3EM bzw. Gen1 3EM) */
  kind?: "switch" | "em";
  /** Leistung in W, solange eingeschaltet (`em`: immer) */
  load?: number;
}

export interface FakeShellyState {
  on: boolean;
  load: number;
  energyWh: number;
  /** MAC im Status (z. B. ein anderes Gerät unter derselben Adresse) */
  mac: string;
  /**
   * Schutzabschaltungen: Gen2 `switch:0.errors`; Gen1 `overpower` → `relays[0].overpower`,
   * `overtemp` → `overtemperature` (Relais und Gerät). Leer: die Felder fehlen
   */
  errors: string[];
  /** `METHODE pfad` bzw. RPC-Methode jeder beantworteten Anfrage */
  requests: string[];
  /** Unvollständige Antworten: Gen2 `switch:0` ohne `output` */
  withoutOutput: boolean;
  /** Gen1 3EM: Felder je Phase überschreiben, z. B. `[{}, { is_valid: false }, {}]`; `undefined` löscht */
  phasePatches: Json[];
  /** Pro 3EM: Fehlerlisten von `em:0`, z. B. `{ errors: ["phase_sequence"], b_errors: […] }` */
  emErrors: Record<string, string[]>;
}

export interface FakeShelly {
  host: string;
  port: number;
  id: string;
  mac: string;
  state: FakeShellyState;
  close(): Promise<void>;
}

type Json = Record<string, unknown>;
const MAC = "AABBCCDDEEFF";

export async function startFakeShelly(options: FakeShellyOptions): Promise<FakeShelly> {
  const id = `shellyplugsg3-${MAC.toLowerCase()}`;
  const state: FakeShellyState = {
    on: false,
    load: options.load ?? 100,
    energyWh: 1234.5,
    ...{ mac: MAC, errors: [] },
    ...{ requests: [], withoutOutput: false, phasePatches: [], emErrors: {} },
  };
  const handler = options.gen === 2 ? new Gen2(options, id, state) : new Gen1(options, state);
  const server = createServer((req, res) => void handle(handler, req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { host: "127.0.0.1", port, id, mac: MAC, state, close };
}

interface Handler {
  answer(req: IncomingMessage, body: string): Promise<[number, Json, Record<string, string>?]>;
}

async function handle(handler: Handler, req: IncomingMessage, res: ServerResponse) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const [status, body, headers] = await handler.answer(req, Buffer.concat(chunks).toString());
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

class Gen2 implements Handler {
  private nonce = randomBytes(8).toString("hex");

  constructor(
    private readonly options: FakeShellyOptions,
    private readonly id: string,
    private readonly state: FakeShellyState,
  ) {}

  async answer(
    req: IncomingMessage,
    body: string,
  ): Promise<[number, Json, Record<string, string>?]> {
    if (req.method === "GET" && req.url === "/shelly") return [200, this.info()];
    if (req.method !== "POST" || req.url !== "/rpc") return [404, {}];
    if (this.options.password && !this.authorized(req.headers.authorization ?? "")) {
      const challenge = `Digest qop="auth", realm="${this.id}", nonce="${this.nonce}", algorithm=SHA-256`;
      return [401, {}, { "www-authenticate": challenge }];
    }
    const request = JSON.parse(body) as { id: number; method: string; params?: Json };
    this.state.requests.push(request.method);
    return [
      200,
      { id: request.id, src: this.id, ...this.call(request.method, request.params ?? {}) },
    ];
  }

  private info(): Json {
    return {
      ...{ name: "Fake Plug", id: this.id, mac: MAC, model: "S3PL-00112EU", gen: 2 },
      ...{ ver: "1.4.4", app: this.options.kind === "em" ? "Pro3EM" : "PlugSG3" },
      ...{ auth_en: Boolean(this.options.password), auth_domain: this.id },
    };
  }

  private call(method: string, params: Json): Json {
    const { state } = this;
    const power = state.on ? state.load : 0;
    const errors = state.errors.length > 0 ? { errors: state.errors } : {};
    const sw = {
      ...{ id: 0, output: state.on, apower: power, aenergy: { total: state.energyWh } },
      ...errors,
    };
    if (method === "Switch.GetStatus") return { result: sw };
    if (method === "Switch.Set") {
      const wasOn = state.on;
      state.on = params.on === true;
      return { result: { was_on: wasOn } };
    }
    if (method === "Shelly.GetStatus") return { result: this.status(sw) };
    return { error: { code: 404, message: `No handler for ${method}` } };
  }

  private status(sw: Json): Json {
    const sys = { sys: { mac: this.state.mac, restart_required: false } };
    if (this.state.withoutOutput) delete sw.output;
    if (this.options.kind !== "em") return { "switch:0": sw, ...sys };
    return {
      ...sys,
      "em:0": { id: 0, total_act_power: this.state.load, ...this.state.emErrors },
      "emdata:0": { id: 0, total_act: this.state.energyWh, total_act_ret: 42 },
    };
  }

  /** Prüft `Authorization: Digest …` mit SHA-256 und qop=auth */
  private authorized(header: string): boolean {
    const params = Object.fromEntries(
      [...header.matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)].map((m) => [m[1], m[2] ?? m[3]]),
    );
    if (params.username !== "admin" || params.nonce !== this.nonce) return false;
    const ha1 = sha256(`admin:${this.id}:${this.options.password}`);
    const ha2 = sha256(`POST:${params.uri}`);
    const expected = sha256(`${ha1}:${this.nonce}:${params.nc}:${params.cnonce}:auth:${ha2}`);
    return params.response === expected;
  }
}

class Gen1 implements Handler {
  constructor(
    private readonly options: FakeShellyOptions,
    private readonly state: FakeShellyState,
  ) {}

  async answer(req: IncomingMessage): Promise<[number, Json, Record<string, string>?]> {
    const url = new URL(req.url ?? "/", "http://fake");
    if (url.pathname === "/shelly") return [200, this.info()];
    if (this.options.password && !this.authorized(req.headers.authorization ?? ""))
      return [401, {}, { "www-authenticate": 'Basic realm="shelly"' }];
    this.state.requests.push(`GET ${url.pathname}${url.search}`);
    if (url.pathname === "/status") return [200, this.status()];
    if (url.pathname === "/relay/0") {
      this.state.on = url.searchParams.get("turn") === "on";
      return [200, { ison: this.state.on }];
    }
    return [404, {}];
  }

  private info(): Json {
    const type = this.options.kind === "em" ? "SHEM-3" : "SHSW-PM";
    const fw = "20230913-112003/v1.14.0-gcb84623";
    return { type, mac: MAC, auth: Boolean(this.options.password), fw, num_outputs: 1 };
  }

  private status(): Json {
    const { state } = this;
    if (this.options.kind === "em") {
      const phase = { power: state.load / 3, total: state.energyWh / 3, total_returned: 10 };
      const patched = [0, 1, 2].map((i) => withPatch({ ...phase, is_valid: true }, state, i));
      return { mac: state.mac, emeters: patched };
    }
    const power = state.on ? state.load : 0;
    const relay = { ison: state.on, ...this.protection() };
    const device = state.errors.includes("overtemp") ? { overtemperature: true } : {};
    // Gen1 zählt in Wattminuten
    const meters = [{ power, total: state.energyWh * 60 }];
    return { mac: state.mac, relays: [relay], meters, ...device };
  }

  private protection(): Json {
    const { errors } = this.state;
    if (errors.length === 0) return {};
    return {
      overpower: errors.includes("overpower"),
      overtemperature: errors.includes("overtemp"),
    };
  }

  private authorized(header: string): boolean {
    const expected = Buffer.from(`admin:${this.options.password}`).toString("base64");
    return header === `Basic ${expected}`;
  }
}

/** Phase `index` mit `phasePatches[index]`; ein Wert `undefined` entfernt das Feld */
function withPatch(phase: Json, state: FakeShellyState, index: number): Json {
  const merged = { ...phase, ...state.phasePatches[index] };
  return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined));
}
