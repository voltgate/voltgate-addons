// Tibber-Pulse-Bridge im lokalen Netz (nach Freischalten des Webservers): `GET /data.json?node_id=1`
// (neuere Firmware: `/node_data.json`) liefert die SML-Rohdaten des Zählers, Basic-Auth `admin`
import type { Clock, Logger } from "@voltgate/sdk/worker";
import { TibberError } from "./api.js";
import { NoSmlFrameError, readMeter, type SmlReading } from "./sml.js";

export interface BridgeOptions {
  host: string;
  port: number;
  password: string;
  nodeId: number;
  /** Uhr für die Pause vor dem zweiten Leseversuch */
  clock: Clock;
  /** Für die Debug-Zeile des zweiten Leseversuchs */
  logger?: Logger;
  timeoutMs?: number;
}

const TIMEOUT_MS = 5_000;
const PATHS = ["/data.json", "/node_data.json"] as const;

/** Pause in echter Zeit vor dem zweiten Leseversuch (ein Telegramm mit 9600 Baud dauert ~0,4 s) */
export const FRAME_RETRY_MS = 500;

/** 404 unter beiden Pfaden: Die Bridge kennt den Node nicht oder der Pulse ist offline */
export class NoNodeDataError extends TibberError {
  constructor(readonly nodeId: number) {
    super("protocol", `Bridge has no data for node ${nodeId} – is the Pulse online?`);
  }
}

/** `path` = Pfad der Antwort (wechselt bei 404 auf die andere Firmware-Variante) */
export type BridgeReading = SmlReading & { crcErrors: number; raw: Uint8Array; path: string };

type Frames = { reading: SmlReading & { crcErrors: number }; raw: Uint8Array };

export class PulseBridge {
  /** Index in `PATHS`; wechselt bei 404 auf die andere Firmware-Variante */
  private path = 0;

  constructor(private readonly opts: BridgeOptions) {}

  /** `raw` = Antwort der Bridge vor dem Parsen (erkennt ein wiederholtes Telegramm) */
  async read(): Promise<BridgeReading> {
    const { reading, raw } = await this.readFrames();
    if (reading.power === null)
      throw new TibberError("protocol", "Meter sends no power (OBIS 16.7.0) – PIN entered?");
    return { ...reading, raw, path: PATHS[this.path] };
  }

  /** Ohne gültigen Rahmen einmal nach FRAME_RETRY_MS neu lesen (Telegramm noch nicht fertig) */
  private async readFrames(): Promise<Frames> {
    const raw = await this.fetchRaw();
    try {
      return { reading: readMeter(raw), raw };
    } catch (err) {
      if (!(err instanceof NoSmlFrameError)) throw err;
      return this.retry(err.crcErrors);
    }
  }

  /** `crcErrors` = CRC-Fehler des ersten Versuchs (für das Log) */
  private async retry(crcErrors: number): Promise<Frames> {
    await this.wait(FRAME_RETRY_MS);
    const raw = await this.fetchRaw();
    try {
      const reading = readMeter(raw);
      this.opts.logger?.debug("tibber sml retry", { result: "ok", crcErrors });
      return { reading, raw };
    } catch (err) {
      this.opts.logger?.debug("tibber sml retry", { result: "failed", crcErrors });
      throw err;
    }
  }

  /** Echte Zeit: im Zeitraffer läuft die Uhr `timeScale`-mal schneller */
  private wait(realMs: number): Promise<void> {
    const { clock } = this.opts;
    return new Promise<void>((resolve) => clock.setTimeout(resolve, realMs * clock.timeScale));
  }

  /** Rohdaten; Netz-, Auth- und HTTP-Fehler werfen sofort (ohne zweiten Versuch) */
  private async fetchRaw(): Promise<Uint8Array> {
    let response = await this.get();
    if (response.status === 404) {
      this.path = (this.path + 1) % PATHS.length;
      response = await this.get();
    }
    if (response.status === 404) throw new NoNodeDataError(this.opts.nodeId);
    if (response.status === 401) throw new TibberError("auth", "Bridge rejected the password");
    if (!response.ok) throw new TibberError("protocol", `Bridge answered HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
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
