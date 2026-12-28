// Gerätetyp `goe-charger`: Freigabe (`frc`), Ladestrom (`amp`, nur ganze Ampere in `mca`…`ama`),
// Phasen (`psm`, nur wenn der Test sie erkannt hat) und Zähler; Kennung ist die Seriennummer `sse`.
// Fällt `frc` auf Neutral (Abstecken, Neustart, Stromausfall), stellt das Addon das zuletzt
// beobachtete `frc` wieder her, bevor es meldet, aber erst nach der Kennung und nur an derselben
// Wallbox (`ForceMemory`).
import {
  changeLog,
  polledDevice,
  type ChangeLog,
  type DeviceContext,
  type DeviceType,
  type LogFields,
  type TestResult,
} from "@voltgate/sdk/worker";
import { GoeClient, GoeError, type GoeStatus } from "./client.js";
import { ForceMemory } from "./force-memory.js";
import {
  FORCE_NEUTRAL,
  FORCE_OFF,
  FORCE_ON,
  parseStatus,
  PHASES_PSM,
  serialOf,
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
    const memory = await ForceMemory.load(ctx.addon.kv, ctx.id, ctx.logger);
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
    const answer = await this.client.status(STATUS_KEYS);
    // Kennung vor jedem Schreiben: Der Core sperrt damit Befehle an ein anderes Gerät (→ ADR-009)
    const serial = serialOf(answer);
    if (serial !== null) this.ctx.identity(serial);
    const status = await this.restored(answer);
    this.last = status;
    // Rohzustand ohne Messwerte (`nrg`, `wh`, `eto`), damit nur ein Wechsel eine Zeile schreibt
    this.changes.debug("goe status", logFieldsOf(status, LOGGED_STATUS_KEYS));
    await this.memory.remember(status.frc, status, "poll");
    publish(this.ctx, status, this.phases);
  }

  async command(capability: string, name: string, args: Record<string, unknown>): Promise<void> {
    const status = this.last ?? (await this.client.status(STATUS_KEYS));
    const values = commandValues(capability, name, args, status);
    const limits = "amp" in values ? logFieldsOf(status, ["mca", "ama"]) : {};
    this.ctx.logger.debug("goe set", { ...values, ...limits });
    await this.client.set(values);
    await this.memory.remember(values.frc, status, "command");
  }

  /**
   * `frc` auf Neutral: Vorgabe zurückschreiben und neu lesen, damit der Core keinen Wechsel ohne
   * Befehl sieht, oder das Neutral als Bedienung annehmen (`ForceMemory.onNeutral`). Scheitert das
   * Schreiben oder bleibt `frc` neutral, wirft es (`polledDevice` setzt `error`, die nächste Abfrage
   * versucht es erneut).
   */
  private async restored(status: GoeStatus): Promise<GoeStatus> {
    if (status.frc !== FORCE_NEUTRAL) return status;
    const outcome = await this.memory.onNeutral(status, this.ctx.clock.now());
    if (outcome === "none") return status;
    if (outcome === "accept") {
      this.changes.info("go-e neutral accepted", {}, { key: FORCE_LOG, state: outcome });
      return status;
    }
    const { restore: frc, cause } = outcome;
    await this.client.set({ frc });
    const next = await this.client.status(STATUS_KEYS);
    if (next.frc === FORCE_NEUTRAL)
      throw new GoeError("protocol", `frc is still neutral after writing ${frc}`);
    this.memory.restored(cause, this.ctx.clock.now());
    const fields = { frc, cause };
    this.changes.info("go-e force state restored", fields, { key: FORCE_LOG, state: cause });
    return next;
  }
}

/** Gemeinsamer Zustand der Logzeilen zu `frc`: eine Zeile je Wechsel der Ursache */
const FORCE_LOG = "goe force";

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
