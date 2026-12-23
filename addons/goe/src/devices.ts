// Gerätetyp `goe-charger`: Freigabe (`frc`), Ladestrom (`amp`, nur ganze Ampere in `mca`…`ama`),
// Phasen (`psm`, nur wenn der Test sie erkannt hat) und Zähler; Kennung ist die Seriennummer `sse`.
// Fällt `frc` auf Neutral (Abstecken, Neustart, Stromausfall), stellt das Addon das zuletzt
// beobachtete `frc` wieder her, bevor es meldet (`ForceMemory`, → QC-016).
import {
  changeLog,
  polledDevice,
  type AddonKv,
  type ChangeLog,
  type DeviceContext,
  type DeviceType,
  type LogFields,
  type Logger,
  type TestResult,
} from "@voltgate/sdk/worker";
import { GoeClient, GoeError, type GoeStatus } from "./client.js";
import {
  FORCE_NEUTRAL,
  FORCE_OFF,
  FORCE_ON,
  parseStatus,
  PHASES_PSM,
  STATUS_KEYS,
} from "./readings.js";

/** Als Typ-Alias, damit er zu `SettingValues` passt */
export type GoeConfig = {
  host: string;
  port?: number;
  /** Abfrageintervall in s */
  pollInterval?: number;
};

const DEFAULT_POLL_S = 2;

export function clientOf(config: GoeConfig): GoeClient {
  return new GoeClient({ host: config.host, port: config.port ?? 80 });
}

export const goeCharger: DeviceType<GoeConfig> = {
  async create(ctx, config) {
    const client = clientOf(config);
    const memory = await ForceMemory.load(ctx.addon.kv, ctx.id, config.host, ctx.logger);
    const charger = new GoeCharger(ctx, client, memory);
    const intervalMs = (config.pollInterval ?? DEFAULT_POLL_S) * 1000;
    return polledDevice(
      ctx,
      intervalMs,
      () => charger.poll(),
      (refresh) => ({
        command: (capability, name, args) => charger.command(capability, name, args).then(refresh),
        test: () => testConnection(client),
      }),
    );
  },
};

/** Abfrage und Befehle einer Wallbox; `last` = zuletzt gelesener Status (Grenzen für Befehle) */
class GoeCharger {
  private last: GoeStatus | null = null;
  private readonly phases: boolean;
  private readonly changes: ChangeLog;

  constructor(
    private readonly ctx: DeviceContext,
    private readonly client: GoeClient,
    private readonly memory: ForceMemory,
  ) {
    this.phases = ctx.provides.includes(PHASES);
    this.changes = changeLog(ctx.logger);
  }

  async poll(): Promise<void> {
    const status = await this.restored(await this.client.status(STATUS_KEYS));
    this.last = status;
    // Rohzustand ohne Messwerte (`nrg`, `wh`, `eto`), damit nur ein Wechsel eine Zeile schreibt
    this.changes.debug("goe status", logFieldsOf(status, LOGGED_STATUS_KEYS));
    await this.memory.remember(status.frc, "poll");
    publish(this.ctx, status, this.phases);
  }

  async command(capability: string, name: string, args: Record<string, unknown>): Promise<void> {
    const status = this.last ?? (await this.client.status(STATUS_KEYS));
    const values = commandValues(capability, name, args, status);
    const limits = "amp" in values ? logFieldsOf(status, ["mca", "ama"]) : {};
    this.ctx.logger.debug("goe set", { ...values, ...limits });
    await this.client.set(values);
    await this.memory.remember(values.frc, "command");
  }

  /**
   * `frc` auf Neutral und ein gemerkter Wert: zurückschreiben und neu lesen, damit der Core keinen
   * Wechsel ohne Befehl sieht. Scheitert das Schreiben, wirft es (`polledDevice` setzt `error`, die
   * nächste Abfrage versucht es erneut).
   */
  private async restored(status: GoeStatus): Promise<GoeStatus> {
    const frc = this.memory.get();
    if (status.frc !== FORCE_NEUTRAL || frc === null) return status;
    await this.client.set({ frc });
    this.ctx.logger.warn("go-e force state restored", { frc, reason: "frc reset to neutral" });
    return this.client.status(STATUS_KEYS);
  }
}

/** Gespeichert im KV unter `frc.<id>`; gilt nur für denselben Host */
interface StoredForce {
  host: string;
  frc: number;
}

/**
 * Zuletzt beobachtetes `frc` ∈ {1, 2} (aus Abfragen und Befehlen, auch nach einer Schaltung in der
 * go-e-App) im Speicher; ins KV nur bei einer Änderung, denn die Abfrage läuft alle 2 s
 */
export class ForceMemory {
  private value: number | null = null;

  private constructor(
    private readonly kv: AddonKv,
    private readonly key: string,
    private readonly host: string,
    private readonly logger: Logger,
  ) {}

  /** Lädt den Eintrag einmal; ein Eintrag mit anderem Host gilt nicht */
  static async load(kv: AddonKv, id: string, host: string, logger: Logger): Promise<ForceMemory> {
    const memory = new ForceMemory(kv, `frc.${id}`, host, logger);
    const stored = await kv.get<StoredForce>(memory.key);
    if (stored?.host === host && isForced(stored.frc)) memory.value = stored.frc;
    return memory;
  }

  get(): number | null {
    return this.value;
  }

  /** `source`: woher der Wert kommt (Abfrage bzw. eigener Befehl) */
  async remember(frc: unknown, source: "poll" | "command"): Promise<void> {
    if (!isForced(frc) || frc === this.value) return;
    this.value = frc;
    this.logger.debug("goe force remembered", { frc, source });
    await this.kv.set(this.key, { host: this.host, frc } satisfies StoredForce);
  }
}

function isForced(frc: unknown): frc is number {
  return frc === FORCE_OFF || frc === FORCE_ON;
}

const PHASES = "charger.phases@1";

/** Schlüssel des Status im Debug-Log: Zustände, keine Messwerte */
const LOGGED_STATUS_KEYS = ["alw", "car", "frc", "amp", "psm", "modelStatus", "pnp"];

/** Einfache Werte der Schlüssel fürs Log; anderes (Listen, Objekte) als JSON */
function logFieldsOf(status: GoeStatus, keys: readonly string[]): LogFields {
  const fields: LogFields = {};
  for (const key of keys) {
    const value = status[key];
    const simple = value === null || ["string", "number", "boolean"].includes(typeof value);
    fields[key] = simple ? (value as LogFields[string]) : JSON.stringify(value);
  }
  return fields;
}

/** `phases` = `false`: Verbindung ohne `charger.phases@1` (keine Umschaltung erkannt) */
function publish(ctx: DeviceContext, status: Record<string, unknown>, phases: boolean): void {
  const reading = parseStatus(status);
  if (typeof status.sse === "string" || typeof status.sse === "number")
    ctx.identity(String(status.sse));
  ctx.publish("charger@1", reading.charger);
  ctx.publish("meter.power@1", reading.meter);
  if (phases && reading.phases !== null) ctx.publish(PHASES, { phases: reading.phases });
}

/** Befehl → Schlüssel für `/api/set`; `status` = zuletzt gelesener Status (Grenzen `mca`, `ama`) */
export function commandValues(
  capability: string,
  name: string,
  args: Record<string, unknown>,
  status: GoeStatus,
): Record<string, number> {
  const command = `${capability}/${name}`;
  if (command === "charger@1/enable") return { frc: args.enabled === true ? FORCE_ON : FORCE_OFF };
  if (command === "charger@1/setCurrent") return { amp: checkedCurrent(args.current, status) };
  if (command === "charger.phases@1/setPhases" && (args.phases === 1 || args.phases === 3))
    return { psm: PHASES_PSM[args.phases] };
  throw new GoeError("protocol", `Unsupported command ${command}`);
}

/**
 * `amp` ist ganzzahlig (uint8) und nur in `mca`…`ama` gültig. Gerundet oder begrenzt wird nicht:
 * Ein anderer Wert ist ein Fehler des Aufrufers und wird abgelehnt, bevor die Wallbox ihn sieht
 */
export function checkedCurrent(current: unknown, status: GoeStatus): number {
  const { mca, ama } = status;
  const inRange =
    typeof current === "number" &&
    Number.isInteger(current) &&
    typeof mca === "number" &&
    typeof ama === "number" &&
    current >= mca &&
    current <= ama;
  if (!inRange)
    throw new GoeError(
      "rejected",
      `current ${String(current)} A outside ${text(mca)}–${text(ama)} A`,
    );
  return current;
}

/** „Verbindung testen“: Modell, Seriennummer (= Kennung), Firmware und ob die Phasen umschaltbar sind */
export async function testConnection(client: GoeClient): Promise<TestResult> {
  try {
    const info = await client.status(["typ", "sse", "fwv", "psm"]);
    const reading = parseStatus(await client.status(STATUS_KEYS));
    const switchable = typeof info.psm === "number";
    const params = { model: text(info.typ), serial: text(info.sse), fw: text(info.fwv) };
    const key = switchable ? "goe.test.ok" : "goe.test.okFixedPhases";
    const provides = ["charger@1", ...(switchable ? [PHASES] : []), "meter.power@1"];
    const model = (typeof info.typ === "string" && info.typ.trim()) || "go-eCharger";
    const details = { ...params, switchable, reading };
    const identity = params.serial === "?" ? {} : { identity: params.serial.slice(0, 80) };
    const result = { ok: true, message: { key, params }, provides, model: model.slice(0, 80) };
    return { ...result, ...identity, details };
  } catch (err) {
    const key = err instanceof GoeError && err.kind === "api" ? "apiOff" : "failed";
    const error = err instanceof Error ? err.message : String(err);
    return { ok: false, message: { key: `goe.test.${key}`, params: { error } } };
  }
}

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "?";
}
