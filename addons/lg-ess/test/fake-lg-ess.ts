// HTTPS-Fake eines LG ESS (Home 8/10 bzw. Home 15) mit selbstsigniertem Zertifikat für Tests
// und E2E: Anmeldung mit `auth_key`, 405 nach Ablauf der Sitzung, `essinfo/home`, `systeminfo`
// und `setting/batt` (lesen per POST mit den Feldern nach evcc #16637, schreiben per PUT)
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";

export type FakeEssModel = "home-8-10" | "home-15";

export interface FakeEssOptions {
  model: FakeEssModel;
  password?: string;
  pmsVersion?: string;
  /** Wechselrichter in der Systeminfo (Standard: Home 8 bzw. Home 15); `null` = ohne Abschnitte `pms` und `batt` */
  inverter?: string | null;
}

/** Seriennummer in der Systeminfo; sie darf nirgends auftauchen */
export const FAKE_SERIAL = "DE2401SERIAL0001";

export interface FakeEssState {
  /** PV in W */
  pv: number;
  /** Hausverbrauch in W */
  load: number;
  /** Batterie in W, positiv = Entladen */
  battery: number;
  soc: number;
  /** Backup-Modus des ESS (`backup_setting`) */
  backupMode: boolean;
  /** Reserve (`backup_soc`) in % */
  reserve: number;
  /** Netzladen (`auto_charge`) */
  autocharge: boolean;
  /** Alle Schreibvorgänge auf `setting/batt` in Reihenfolge */
  writes: BattWrite[];
  /** Antwort auf das Schreiben: `fail` = Fehlerstatus, `no-status` = Antwort ohne `status` */
  battAnswer: "success" | "fail" | "no-status";
  /** Systeminfo antwortet mit einem Fehler */
  infoFails: boolean;
  logins: number;
  /** Antworten auf diesen Pfad (`*` = alle) Byte für Byte in diesem Abstand [ms] */
  trickle: { path: string; ms: number } | null;
  /** `METHODE pfad` jeder Anfrage */
  requests: string[];
}

export interface FakeEss {
  host: string;
  port: number;
  password: string;
  state: FakeEssState;
  /** Netz in W (positiv = Bezug) = Verbrauch − PV − Batterie */
  grid(): number;
  /** Macht den aktuellen `auth_key` ungültig (nächste Anfrage → 405) */
  expireSession(): void;
  /** Alle ausgegebenen `auth_key` (für Tests, dass keiner im Log steht) */
  authKeys: string[];
  close(): Promise<void>;
}

export interface BattWrite {
  backupSoc: number;
  autocharge: boolean;
}

type Json = Record<string, unknown>;

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

export async function startFakeEss(options: FakeEssOptions): Promise<FakeEss> {
  const password = options.password ?? "aabbccddeeff";
  const state: FakeEssState = {
    ...{ pv: 4000, load: 1500, battery: -1000, soc: 55 },
    ...{ backupMode: false, reserve: 20, autocharge: false, writes: [], battAnswer: "success" },
    ...{ logins: 0, requests: [], trickle: null, infoFails: false },
  };
  const ess = new Ess(options, password, state);
  const tls = { key: fixture("self-signed.key"), cert: fixture("self-signed.crt") };
  const server = createServer(tls, (req, res) => void handle(ess, req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    ...{ host: "127.0.0.1", port, password, state },
    grid: () => ess.grid(),
    expireSession: () => (ess.authKey = null),
    authKeys: ess.issued,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

class Ess {
  authKey: string | null = null;
  readonly issued: string[] = [];

  constructor(
    readonly options: FakeEssOptions,
    readonly password: string,
    readonly state: FakeEssState,
  ) {}

  grid(): number {
    return this.state.load - this.state.pv - this.state.battery;
  }

  answer(method: string, path: string, body: Json): [number, Json] {
    if (method === "PUT" && path === "/v1/user/setting/login") return this.login(body);
    if (!this.authKey || body.auth_key !== this.authKey) return [405, {}];
    if (method === "POST" && path === "/v1/user/essinfo/home") return [200, this.home()];
    if (method === "POST" && path === "/v1/user/setting/systeminfo")
      return this.state.infoFails ? [500, {}] : [200, this.info()];
    if (method === "POST" && path === "/v1/user/setting/batt") return [200, this.settings()];
    if (method === "PUT" && path === "/v1/user/setting/batt") return this.batt(body);
    return [404, { error: "not found" }];
  }

  private login(body: Json): [number, Json] {
    this.state.logins++;
    if (body.password !== this.password) return [200, { status: "password mismatched" }];
    this.authKey = randomBytes(8).toString("hex");
    this.issued.push(this.authKey);
    return [200, { status: "success", auth_key: this.authKey }];
  }

  /** Wie die Firmware: Zahlen und Schalter als Strings */
  private settings(): Json {
    const { backupMode, reserve, autocharge } = this.state;
    return {
      ...{ status: "success", alg_setting: "1", backup_setting: backupMode ? "on" : "off" },
      ...{ backup_soc: String(reserve), auto_charge: autocharge ? "1" : "0" },
      ...{ safety_soc: "5", winter_setting: "off", winter_status: "off" },
    };
  }

  private batt(body: Json): [number, Json] {
    const soc = Number(body.backup_soc);
    const valid = body.backupmode === "on" && ["0", "1"].includes(String(body.autocharge));
    if (!valid || !Number.isInteger(soc) || soc < 0 || soc > 100) return [400, { status: "fail" }];
    const answer = this.state.battAnswer;
    if (answer === "fail") return [200, { status: "fail" }];
    const write = { backupSoc: soc, autocharge: body.autocharge === "1" };
    this.state.writes.push(write);
    Object.assign(this.state, { backupMode: true, reserve: soc, autocharge: write.autocharge });
    return [200, answer === "no-status" ? {} : { status: "success" }];
  }

  private info(): Json {
    const pms_version = this.options.pmsVersion ?? "10.10.7480";
    const version = { pms_version, pcs_version: "1.0", bms_version: "1.0" };
    const { model, inverter = model === "home-15" ? "D015KE1N211" : "D008KE1N211" } = this.options;
    if (inverter === null) return { version };
    const pms = { model: inverter, serialno: FAKE_SERIAL, ac_input_power: "8000" };
    return { version, pms, batt: { capacity: "142", type: "HBC" } };
  }

  private home(): Json {
    const { pv, battery, soc } = this.state;
    const grid = this.grid();
    const flags = { selling: grid < 0, discharging: battery > 0, charging: battery < 0 };
    const fromGrid = this.state.autocharge && battery < 0;
    return this.options.model === "home-15"
      ? home15(pv, grid, battery, soc, flags)
      : home810(pv, grid, battery, soc, { ...flags, fromGrid });
  }
}

interface Flags {
  selling: boolean;
  discharging: boolean;
  charging: boolean;
  /** Lädt aus dem Netz (nur Home 8/10) */
  fromGrid?: boolean;
}

/** Home 8/10: Beträge als Strings in W, Richtung als "0"/"1" */
function home810(pv: number, grid: number, battery: number, soc: number, flags: Flags): Json {
  const text = (value: number) => String(Math.abs(value));
  const flag = (value: boolean) => (value ? "1" : "0");
  return {
    statistics: {
      ...{ pcs_pv_total_power: text(pv), grid_power: text(grid), batconv_power: text(battery) },
      ...{ bat_user_soc: String(soc), load_power: "0", bat_use: "1", bat_status: "1" },
    },
    direction: {
      is_grid_selling_: flag(flags.selling),
      is_grid_buying_: flag(!flags.selling && grid !== 0),
      is_battery_discharging_: flag(flags.discharging),
      is_battery_charging_: flag(flags.charging),
      is_charging_from_grid_: flag(flags.fromGrid === true),
    },
  };
}

/** Home 15: ganze Zahlen in 100 W */
function home15(pv: number, grid: number, battery: number, soc: number, flags: Flags): Json {
  const tenth = (value: number) => Math.round(Math.abs(value) / 100);
  return {
    statistics: {
      ...{ pv_total_power_01kW: tenth(pv), grid_power_01kW: tenth(grid) },
      ...{ batt_conv_power_01kW: tenth(battery), bat_user_soc: soc },
    },
    direction: {
      is_grid_selling_: flags.selling ? 1 : 0,
      is_battery_discharging_: flags.discharging ? 1 : 0,
    },
  };
}

async function handle(ess: Ess, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const path = req.url ?? "/";
  ess.state.requests.push(`${req.method} ${path}`);
  const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString()) as Json) : {};
  const [status, answer] = ess.answer(req.method ?? "GET", path, body);
  res.writeHead(status, { "content-type": "application/json" });
  const text = JSON.stringify(answer);
  const { trickle } = ess.state;
  if (!trickle || (trickle.path !== "*" && trickle.path !== path)) return void res.end(text);
  for (const char of text) {
    if (res.destroyed) return;
    res.write(char);
    await new Promise((resolve) => setTimeout(resolve, trickle.ms));
  }
  res.end();
}
