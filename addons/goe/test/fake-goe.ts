// HTTP-Fake einer go-eCharger (API v2) für Tests und E2E: Zustandsmaschine Auto ab → steckt an →
// lädt → fertig, Freigabe über `frc`, Ladestrom `amp`, Phasenumschaltung `psm`. Ein Wechsel von
// `psm` unter Last pausiert die Ladung wie die Firmware (`car` 4, `modelStatus` 23, API #121).
// Abstecken setzt `frc` auf Neutral wie die Firmware (API #117); `alw` folgt dann der eigenen Logik.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeGoeOptions {
  /** Ohne Phasenumschaltung fehlt `psm` (ältere Hardware) */
  phaseSwitch?: boolean;
  /** `ama` in A */
  maxCurrent?: number;
  /** Mit `false` antwortet die Wallbox mit 404 („HTTP API v2“ in der App aus) */
  apiV2?: boolean;
}

export interface FakeGoeState {
  plugged: boolean;
  /** Akku voll: die Wallbox meldet „fertig“ */
  full: boolean;
  frc: number;
  amp: number;
  ama: number;
  mca: number;
  psm: number;
  /** Seriennummer (`sse`) */
  sse: string;
  /** Neustart-Zähler; mit `null` fehlt der Schlüssel in der Antwort */
  rbc: number | null;
  /** So viele Abfragen dauert die Pause nach einem Phasenwechsel unter Last noch */
  pauseReads: number;
  energyWh: number;
  sessionWh: number;
  /** Pfad und Query jeder Anfrage */
  requests: string[];
  /** Lehnt jeden Schreibzugriff mit „key not allowed“ ab */
  readOnly: boolean;
}

export interface FakeGoe {
  host: string;
  port: number;
  state: FakeGoeState;
  plugIn(): void;
  unplug(): void;
  finish(): void;
  /** Neustart bzw. Stromausfall: `rbc` + 1, `frc` neutral, das Auto bleibt angesteckt */
  reboot(): void;
  /** Aktuelle Ladeleistung in W */
  power(): number;
  close(): Promise<void>;
}

const VOLTAGE = 230;
const WRITABLE = new Set(["frc", "amp", "psm"]);

export async function startFakeGoe(options: FakeGoeOptions = {}): Promise<FakeGoe> {
  const ama = options.maxCurrent ?? 16;
  const state: FakeGoeState = {
    ...{ plugged: false, full: false, frc: 0, amp: ama, ama, mca: 6, psm: 2, sse: "123456" },
    ...{ rbc: 1, pauseReads: 0 },
    ...{ energyWh: 5000, sessionWh: 0, requests: [], readOnly: false },
  };
  const charger = new Charger(state, options);
  const server = createServer((req, res) => handle(charger, req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    host: "127.0.0.1",
    port,
    state,
    plugIn: () => charger.update(() => Object.assign(state, { plugged: true, sessionWh: 0 })),
    unplug: () =>
      charger.update(() => Object.assign(state, { plugged: false, full: false, frc: 0 })),
    reboot: () => charger.update(() => Object.assign(state, { frc: 0, rbc: (state.rbc ?? 0) + 1 })),
    finish: () => charger.update(() => (state.full = true)),
    power: () => charger.power(),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

class Charger {
  private last = performance.now();

  constructor(
    readonly state: FakeGoeState,
    readonly options: FakeGoeOptions,
  ) {}

  get phases(): 1 | 3 {
    return this.state.psm === 1 ? 1 : 3;
  }

  get allowed(): boolean {
    return this.state.frc !== 1;
  }

  /** Unknown/Error=0, Idle=1, Charging=2, WaitCar=3, Complete=4 */
  get car(): number {
    if (!this.state.plugged) return 1;
    if (this.state.full || this.state.pauseReads > 0) return 4;
    return this.allowed ? 2 : 3;
  }

  power(): number {
    return this.car === 2 ? this.state.amp * VOLTAGE * this.phases : 0;
  }

  /** Energie bis jetzt aufsummieren, dann den Zustand ändern */
  update(change: () => void = () => {}): void {
    const now = performance.now();
    const wh = (this.power() * (now - this.last)) / 3_600_000;
    this.state.energyWh += wh;
    this.state.sessionWh += wh;
    this.last = now;
    change();
  }

  status(): Record<string, unknown> {
    this.update();
    const { state } = this;
    const current = this.car === 2 ? state.amp : 0;
    const currents = [current, this.phases === 3 ? current : 0, this.phases === 3 ? current : 0];
    const powers = currents.map((a) => a * VOLTAGE);
    const nrg = [230, 230, 230, 0, ...currents, ...powers, 0, this.power(), 1, 1, 1, 0];
    const base = { alw: this.allowed, car: this.car, amp: state.amp, ama: state.ama };
    const extra = { mca: state.mca, frc: state.frc, nrg, wh: state.sessionWh };
    const modelStatus = state.pauseReads > 0 ? 23 : 3;
    const meter = { eto: Math.round(state.energyWh), pnp: this.phases, modelStatus };
    const info = { typ: "go-eCharger", sse: state.sse, fwv: "56.8" };
    const psm = this.options.phaseSwitch === false ? {} : { psm: state.psm };
    const counter = state.rbc === null ? {} : { rbc: state.rbc };
    if (state.pauseReads > 0) state.pauseReads--;
    return { ...base, ...extra, ...meter, ...info, ...psm, ...counter };
  }

  set(query: URLSearchParams): Record<string, unknown> {
    this.update();
    const answer: Record<string, unknown> = {};
    for (const [key, raw] of query) answer[key] = this.apply(key, raw);
    return answer;
  }

  private apply(key: string, raw: string): true | string {
    if (!this.writable(key)) return "key not allowed";
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      return "invalid json";
    }
    if (typeof value !== "number" || !this.valid(key, value)) return "value out of range";
    // Phasenwechsel unter Last: die Firmware pausiert die Ladung für zwei Abfragen
    if (key === "psm" && value !== this.state.psm && this.car === 2) this.state.pauseReads = 2;
    (this.state as unknown as Record<string, number>)[key] = value;
    return true;
  }

  private writable(key: string): boolean {
    if (this.state.readOnly || !WRITABLE.has(key)) return false;
    return key !== "psm" || this.options.phaseSwitch !== false;
  }

  private valid(key: string, value: number): boolean {
    if (key === "frc") return [0, 1, 2].includes(value);
    if (key === "psm") return [0, 1, 2].includes(value);
    return Number.isInteger(value) && value >= 6 && value <= this.state.ama;
  }
}

function handle(charger: Charger, req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? "/", "http://fake");
  charger.state.requests.push(`${url.pathname}${url.search}`);
  if (charger.options.apiV2 === false) return send(res, 404, { error: "not found" });
  if (url.pathname === "/api/status") {
    const keys = url.searchParams.get("filter")?.split(",");
    const status = charger.status();
    const filtered = keys
      ? Object.fromEntries(keys.flatMap((k) => (k in status ? [[k, status[k]]] : [])))
      : status;
    return send(res, 200, filtered);
  }
  if (url.pathname === "/api/set") return send(res, 200, charger.set(url.searchParams));
  send(res, 404, { error: "not found" });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
