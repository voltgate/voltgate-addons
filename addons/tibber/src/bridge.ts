// Tibber-Pulse-Bridge im lokalen Netz (nach Freischalten des Webservers): `GET /data.json?node_id=1`
// (neuere Firmware: `/node_data.json`) liefert die SML-Rohdaten des Zählers, Basic-Auth `admin`
import { TibberError } from "./api.js";
import { readMeter, type SmlReading } from "./sml.js";

export interface BridgeOptions {
  host: string;
  port: number;
  password: string;
  nodeId: number;
  timeoutMs?: number;
}

const TIMEOUT_MS = 5_000;
const PATHS = ["/data.json", "/node_data.json"] as const;

/** 404 unter beiden Pfaden: Die Bridge kennt den Node nicht oder der Pulse ist offline */
export class NoNodeDataError extends TibberError {
  constructor(readonly nodeId: number) {
    super("protocol", `Bridge has no data for node ${nodeId} – is the Pulse online?`);
  }
}

/** `path` = Pfad der Antwort (wechselt bei 404 auf die andere Firmware-Variante) */
export type BridgeReading = SmlReading & { crcErrors: number; raw: Uint8Array; path: string };

export class PulseBridge {
  /** Index in `PATHS`; wechselt bei 404 auf die andere Firmware-Variante */
  private path = 0;

  constructor(private readonly opts: BridgeOptions) {}

  /** `raw` = Antwort der Bridge vor dem Parsen (erkennt ein wiederholtes Telegramm) */
  async read(): Promise<BridgeReading> {
    let response = await this.get();
    if (response.status === 404) {
      this.path = (this.path + 1) % PATHS.length;
      response = await this.get();
    }
    if (response.status === 404) throw new NoNodeDataError(this.opts.nodeId);
    if (response.status === 401) throw new TibberError("auth", "Bridge rejected the password");
    if (!response.ok) throw new TibberError("protocol", `Bridge answered HTTP ${response.status}`);
    const raw = new Uint8Array(await response.arrayBuffer());
    const reading = readMeter(raw);
    if (reading.power === null)
      throw new TibberError("protocol", "Meter sends no power (OBIS 16.7.0) – PIN entered?");
    return { ...reading, raw, path: PATHS[this.path] };
  }

  private async get(): Promise<Response> {
    const { host, port, password, nodeId } = this.opts;
    const name = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
    const url = `http://${name}${port === 80 ? "" : `:${port}`}${PATHS[this.path]}?node_id=${nodeId}`;
    const authorization = `Basic ${Buffer.from(`admin:${password}`).toString("base64")}`;
    const signal = AbortSignal.timeout(this.opts.timeoutMs ?? TIMEOUT_MS);
    try {
      return await fetch(url, { headers: { authorization }, signal });
    } catch (err) {
      const reason = err instanceof Error && err.cause instanceof Error ? err.cause : err;
      const message = reason instanceof Error ? reason.message : String(reason);
      throw new TibberError("network", `${host} not reachable (${message})`, { cause: err });
    }
  }
}
