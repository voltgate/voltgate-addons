// Eine Verbindung je ESS (Host, Port, Passwort) für alle Geräte des Addons: PV/Batterie und
// Netzzähler teilen sich Anmeldung und Abfrage, damit sie sich nicht gegenseitig abmelden
import type { Logger } from "@voltgate/sdk/worker";
import type { BatteryTarget } from "./control.js";
import { EssError, EssHttp } from "./http.js";
import { parseBatterySettings, type BatterySettings } from "./readings.js";
import { EssSession } from "./session.js";

export interface EssConnectionOptions {
  host: string;
  port: number;
  password: string;
  insecureTls: boolean;
  now: () => number;
  /** Logger der Verbindung (`ess=<host>`), geteilt von allen Geräten des ESS */
  logger: Logger;
}

const BATT_PATH = "/v1/user/setting/batt";

/** So lange gilt eine Antwort von `essinfo/home` für alle Geräte */
const SHARE_MS = 1_000;

export class EssConnection {
  private readonly http: EssHttp;
  private readonly session: EssSession;
  private latest: { at: number; body: unknown } | null = null;
  private pending: Promise<unknown> | null = null;

  constructor(private readonly opts: EssConnectionOptions) {
    this.http = new EssHttp(opts);
    this.session = new EssSession(this.http, opts);
  }

  /** `POST /v1/user/essinfo/home`; gleichzeitige und kurz aufeinanderfolgende Abfragen teilen sich eine */
  async home(): Promise<unknown> {
    const now = this.opts.now();
    if (this.latest && now - this.latest.at < SHARE_MS) return this.latest.body;
    this.pending ??= this.session
      .call("POST", "/v1/user/essinfo/home")
      .then((body) => (this.latest = { at: this.opts.now(), body }).body)
      .finally(() => (this.pending = null));
    return this.pending;
  }

  systemInfo(): Promise<unknown> {
    return this.session.call("POST", "/v1/user/setting/systeminfo");
  }

  /** Backup-Modus, Reserve und Netzladen, wie sie das ESS gerade hat */
  async readBatterySettings(): Promise<BatterySettings> {
    return parseBatterySettings(await this.session.call("POST", BATT_PATH));
  }

  /**
   * Reserve und Netzladen setzen (Backup-Modus bleibt an, sonst gilt die Reserve nicht). Nur eine
   * Antwort mit `status: "success"` zählt als geschrieben
   */
  async writeBatterySettings({ backupSoc, autocharge }: BatteryTarget): Promise<void> {
    const body = {
      backupmode: "on",
      backup_soc: String(backupSoc),
      autocharge: autocharge ? "1" : "0",
    };
    const answer = (await this.session.call("PUT", BATT_PATH, body)) as { status?: unknown } | null;
    const status = typeof answer?.status === "string" ? answer.status : "no status";
    this.opts.logger.debug("lg battery write", { backupSoc, autocharge, status });
    if (status !== "success")
      throw new EssError("control", `backup_soc ${backupSoc} rejected (${status})`);
    this.latest = null;
  }

  close(): void {
    this.http.close();
  }
}

const shared = new Map<string, { connection: EssConnection; users: number }>();

/** Gemeinsame Verbindung ausleihen; `release` schließt sie mit dem letzten Gerät */
export function acquireConnection(opts: EssConnectionOptions) {
  // Ohne Logger im Schlüssel: Die Verbindung loggt mit dem Logger des ersten Geräts
  const key = [opts.host, opts.port, opts.password, opts.insecureTls].join("\u0000");
  const entry = shared.get(key) ?? { connection: new EssConnection(opts), users: 0 };
  entry.users++;
  shared.set(key, entry);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (--entry.users > 0) return;
    shared.delete(key);
    entry.connection.close();
  };
  return { connection: entry.connection, release };
}
