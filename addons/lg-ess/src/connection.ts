// Eine Verbindung je ESS (Host, Port, Passwort) für alle Geräte des Addons: PV/Batterie und
// Netzzähler teilen sich Anmeldung und Abfrage, damit sie sich nicht gegenseitig abmelden
import { EssError, EssHttp } from "./http.js";
import { EssSession } from "./session.js";

export interface EssConnectionOptions {
  host: string;
  port: number;
  password: string;
  insecureTls: boolean;
  now: () => number;
}

/** So lange gilt eine Antwort von `essinfo/home` für alle Geräte */
const SHARE_MS = 1_000;

export class EssConnection {
  private readonly http: EssHttp;
  private readonly session: EssSession;
  private latest: { at: number; body: unknown } | null = null;
  private pending: Promise<unknown> | null = null;

  constructor(private readonly opts: EssConnectionOptions) {
    this.http = new EssHttp(opts);
    this.session = new EssSession(this.http, opts.password, opts.now);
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

  /** Reserve der Batterie setzen (wie evcc: `backupmode` an, `autocharge` an) */
  async setBackupSoc(soc: number): Promise<void> {
    const body = { backupmode: "on", backup_soc: String(soc), autocharge: "1" };
    const answer = (await this.session.call("PUT", "/v1/user/setting/batt", body)) as {
      status?: unknown;
    } | null;
    if (typeof answer?.status === "string" && answer.status !== "success")
      throw new EssError("control", `backup_soc ${soc} rejected (${answer.status})`);
    this.latest = null;
  }

  close(): void {
    this.http.close();
  }
}

const shared = new Map<string, { connection: EssConnection; users: number }>();

/** Gemeinsame Verbindung ausleihen; `release` schließt sie mit dem letzten Gerät */
export function acquireConnection(opts: EssConnectionOptions) {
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
