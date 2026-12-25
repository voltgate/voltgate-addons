// Gerätetypen: `lg-ess` (Home 8/10 und Home 15, Modell je Abfrage erkannt; PV als meter.power@1,
// battery@1 und battery.control@1, soweit der Test sie erkannt hat) und `lg-ess-grid` (Netz als
// meter.power@1). Ein ESS steht damit an drei Knoten (Erzeuger, Speicher, Netz)
import {
  changeLog,
  polledDevice,
  type ChangeLog,
  type DeviceContext,
  type DeviceHandle,
  type DeviceType,
} from "@voltgate/sdk/worker";
import { acquireConnection, type EssConnection } from "./connection.js";
import {
  BATTERY_MODES,
  BatteryControl,
  limitsOf,
  modeOf,
  validLimits,
  wakeKey,
  type BatteryMode,
  type BatteryTarget,
  type SocLimits,
} from "./control.js";
import { EssError } from "./http.js";
import {
  CONTROL_MIN_BUILD,
  detectModel,
  directionOf,
  firmwareBuild,
  parseHome,
  pmsVersionOf,
  type BatterySettings,
} from "./readings.js";
import { testConnection } from "./test-connection.js";

/** Als Typ-Alias, damit er zu `SettingValues` passt */
export type EssConfig = {
  host: string;
  password: string;
  port?: number;
  insecureTls?: boolean;
  minSoc?: number;
  maxSoc?: number;
  /** Abfrageintervall in s */
  pollInterval?: number;
};

const DEFAULT_POLL_S = 5;
/** So oft liest das Addon die Einstellungen der Batterie (außerdem nach jedem Schreiben) */
export const SETTINGS_INTERVAL_MS = 30_000;

/** Bis Version 2.1 sicherte das Addon den Modus selbst; der Schlüssel wird beim Start entfernt */
export function legacyModeKey(deviceId: string): string {
  return `mode.${deviceId}`;
}

function lease(ctx: DeviceContext, config: EssConfig) {
  const { host, password } = config;
  const insecureTls = config.insecureTls ?? true;
  const now = () => ctx.clock.now();
  // Eine Verbindung für mehrere Geräte: Logger des Addons mit dem ESS statt des Geräts
  const logger = ctx.addon.logger.child({ ess: host });
  const port = config.port ?? 443;
  return acquireConnection({ host, port, password, insecureTls, now, logger });
}

function intervalOf(config: EssConfig): number {
  return (config.pollInterval ?? DEFAULT_POLL_S) * 1000;
}

/** Handle, das beim Stoppen auch Steuerung und Verbindung freigibt, der Reihe nach */
function withRelease(
  handle: DeviceHandle,
  ...cleanups: (() => void | Promise<void>)[]
): DeviceHandle {
  return {
    ...handle,
    stop: async () => {
      await handle.stop?.();
      for (const cleanup of cleanups) await cleanup();
    },
  };
}

/** Home 8/10 und Home 15 in einem Typ; das Modell erkennt jede Abfrage an den Feldern */
export const essDevice: DeviceType<EssConfig> = {
  async create(ctx, config) {
    const { connection, release } = lease(ctx, config);
    const device = new EssBattery(ctx, connection, config);
    await device.prepare();
    const handle = polledDevice(
      ctx,
      intervalOf(config),
      () => device.poll(),
      (refresh) => ({
        command: (_capability, _name, args) => device.setMode(args.mode).then(refresh),
        test: () => testConnection(connection, "ess", limitsOf(config)),
      }),
    );
    return withRelease(handle, () => device.stop(), release);
  },
};

export const essGrid: DeviceType<EssConfig> = {
  create(ctx, config) {
    const { connection, release } = lease(ctx, config);
    const poll = async () => {
      const body = await connection.home();
      ctx.publish("meter.power@1", { power: parseHome(detectModel(body), body).grid });
    };
    const handle = polledDevice(ctx, intervalOf(config), poll, () => ({
      test: () => testConnection(connection, "grid", limitsOf(config)),
    }));
    return withRelease(handle, release);
  },
};

/**
 * PV und Batterie eines ESS; Steuerung nur mit `battery.control@1` (ab Firmware-Build 7430). Der
 * Modus kommt aus den Einstellungen des ESS, gelesen alle 30 s und nach jedem Schreiben
 */
class EssBattery {
  private controllable: boolean | null = null;
  private soc: number | null = null;
  private settings: { at: number; value: BatterySettings } | null = null;
  private readonly limits: SocLimits;
  private readonly control: BatteryControl;
  private readonly changes: ChangeLog;

  constructor(
    private readonly ctx: DeviceContext,
    private readonly connection: EssConnection,
    config: EssConfig,
  ) {
    this.limits = limitsOf(config);
    this.changes = changeLog(ctx.logger);
    this.control = new BatteryControl(
      {
        ...{ clock: ctx.clock, logger: ctx.logger, kv: ctx.addon.kv, key: wakeKey(ctx.id) },
        write: (target) => this.write(target),
        refresh: () => this.publishMode(true),
      },
      this.limits,
    );
  }

  /** Alten Modus-Schlüssel entfernen, ein unterbrochenes Aufwecken beenden */
  async prepare(): Promise<void> {
    await this.ctx.addon.kv.delete(legacyModeKey(this.ctx.id));
    try {
      await this.control.resume();
    } catch (err) {
      // Bleibt im KV und wird beim nächsten Start erneut geschrieben; die Abfrage meldet `charge`
      const error = err instanceof Error ? err.message : String(err);
      this.ctx.logger.warn("battery wake-up resume failed", { error });
    }
  }

  async poll(): Promise<void> {
    this.controllable ??= await this.detectControl();
    const body = await this.connection.home();
    const model = detectModel(body);
    this.changes.debug("lg ess model", { model, ...directionOf(body) }, { state: model });
    const reading = parseHome(model, body);
    this.soc = reading.soc;
    this.ctx.publish("meter.power@1", { power: reading.pv });
    // Reserve nur mit Steuerung: Nur dann schreibt das Addon `minSoc` als Entladegrenze im Modus `normal`
    const reserve = this.controllable ? { reserveSoc: this.limits.minSoc } : {};
    this.ctx.publish("battery@1", { soc: reading.soc, power: reading.battery, ...reserve });
    if (this.controllable) await this.publishMode(false);
  }

  async setMode(mode: unknown): Promise<void> {
    if (!BATTERY_MODES.includes(mode as BatteryMode))
      throw new EssError("control", `Unknown battery mode ${String(mode)}`);
    if (this.controllable === false)
      throw new EssError("control", `Battery control needs PMS build ${CONTROL_MIN_BUILD}`);
    if (mode !== "normal") this.checkLimits(mode as BatteryMode);
    const soc = this.soc ?? (await this.readSoc());
    const current = this.settings?.value ?? (await this.readSettings());
    await this.control.set(mode as BatteryMode, soc, current);
  }

  stop(): Promise<void> {
    return this.control.stop();
  }

  /** `charge`/`hold` nur mit `minSoc < maxSoc`; `normal` bleibt immer erlaubt (sicherer Zustand) */
  private checkLimits(mode: BatteryMode): void {
    if (validLimits(this.limits)) return;
    const { minSoc, maxSoc } = this.limits;
    const reason = "minSoc must be below maxSoc";
    this.ctx.logger.warn("battery mode rejected", { mode, minSoc, maxSoc, reason });
    throw new EssError("control", `minSoc ${minSoc} % must be below maxSoc ${maxSoc} %`);
  }

  /** Modus vom Gerät melden; `fresh` liest die Einstellungen in jedem Fall neu */
  private async publishMode(fresh: boolean): Promise<void> {
    const cached = this.settings;
    const usable = !fresh && cached && this.ctx.clock.now() - cached.at < SETTINGS_INTERVAL_MS;
    const settings = usable ? cached.value : await this.readSettings();
    this.ctx.publish("battery.control@1", { mode: modeOf(settings, this.limits) });
  }

  private async readSettings(): Promise<BatterySettings> {
    const value = await this.connection.readBatterySettings();
    this.settings = { at: this.ctx.clock.now(), value };
    const mode = modeOf(value, this.limits);
    this.changes.debug("lg battery settings", { ...value, mode });
    return value;
  }

  /** Nach jedem Schreiben gelten die gemerkten Einstellungen nicht mehr */
  private async write(target: BatteryTarget): Promise<void> {
    this.settings = null;
    await this.connection.writeBatterySettings(target);
  }

  private async readSoc(): Promise<number> {
    const body = await this.connection.home();
    return parseHome(detectModel(body), body).soc;
  }

  /** Ohne `battery.control@1` in `ctx.provides` (Test ohne Steuerung) nie steuerbar */
  private async detectControl(): Promise<boolean> {
    if (!this.ctx.provides.includes("battery.control@1")) return false;
    const version = pmsVersionOf(await this.connection.systemInfo());
    const build = firmwareBuild(version);
    const controllable = build !== null && build >= CONTROL_MIN_BUILD;
    this.ctx.logger.info("lg ess firmware", { version, controllable });
    return controllable;
  }
}
