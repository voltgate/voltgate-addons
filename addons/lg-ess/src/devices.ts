// Gerätetypen: `lg-ess` (Home 8/10 und Home 15, Modell je Abfrage erkannt; PV als meter.power@1,
// battery@1 und battery.control@1, soweit der Test sie erkannt hat) und `lg-ess-grid` (Netz als
// meter.power@1). Ein ESS steht damit an drei Knoten (Erzeuger, Speicher, Netz)
import {
  polledDevice,
  type DeviceContext,
  type DeviceHandle,
  type DeviceType,
} from "@voltgate/sdk/worker";
import { acquireConnection, type EssConnection } from "./connection.js";
import { BATTERY_MODES, BatteryControl, type BatteryMode } from "./control.js";
import { EssError } from "./http.js";
import {
  CONTROL_MIN_BUILD,
  detectModel,
  firmwareBuild,
  parseHome,
  pmsVersionOf,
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

/** KV-Schlüssel des zuletzt gesetzten Modus eines Geräts */
export function modeKey(deviceId: string): string {
  return `mode.${deviceId}`;
}

function lease(ctx: DeviceContext, config: EssConfig) {
  const { host, password } = config;
  const insecureTls = config.insecureTls ?? true;
  const now = () => ctx.clock.now();
  return acquireConnection({ host, port: config.port ?? 443, password, insecureTls, now });
}

function intervalOf(config: EssConfig): number {
  return (config.pollInterval ?? DEFAULT_POLL_S) * 1000;
}

/** Handle, das beim Stoppen auch Steuerung und Verbindung freigibt */
function withRelease(handle: DeviceHandle, ...cleanups: (() => void)[]): DeviceHandle {
  return {
    ...handle,
    stop: async () => {
      await handle.stop?.();
      for (const cleanup of cleanups) cleanup();
    },
  };
}

/** Home 8/10 und Home 15 in einem Typ; das Modell erkennt jede Abfrage an den Feldern */
export const essDevice: DeviceType<EssConfig> = {
  async create(ctx, config) {
    const { connection, release } = lease(ctx, config);
    const device = new EssBattery(ctx, connection, config);
    await device.restoreMode();
    const handle = polledDevice(
      ctx,
      intervalOf(config),
      () => device.poll(),
      (refresh) => ({
        command: (_capability, _name, args) => device.setMode(args.mode).then(refresh),
        test: () => testConnection(connection, "ess"),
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
      test: () => testConnection(connection, "grid"),
    }));
    return withRelease(handle, release);
  },
};

/** PV und Batterie eines ESS; Steuerung nur mit `battery.control@1` (ab Firmware-Build 7430) */
class EssBattery {
  private controllable: boolean | null = null;
  private soc: number | null = null;
  private readonly control: BatteryControl;

  constructor(
    private readonly ctx: DeviceContext,
    private readonly connection: EssConnection,
    config: EssConfig,
  ) {
    const limits = { minSoc: config.minSoc ?? 20, maxSoc: config.maxSoc ?? 95 };
    const setBackupSoc = (soc: number) => connection.setBackupSoc(soc);
    this.control = new BatteryControl({ ...ctx, setBackupSoc }, limits);
  }

  async restoreMode(): Promise<void> {
    const stored = await this.ctx.addon.kv.get<BatteryMode>(modeKey(this.ctx.id));
    if (stored && BATTERY_MODES.includes(stored)) this.control.mode = stored;
  }

  async poll(): Promise<void> {
    this.controllable ??= await this.detectControl();
    const body = await this.connection.home();
    const reading = parseHome(detectModel(body), body);
    this.soc = reading.soc;
    this.ctx.publish("meter.power@1", { power: reading.pv });
    this.ctx.publish("battery@1", { soc: reading.soc, power: reading.battery });
    if (this.controllable) this.ctx.publish("battery.control@1", { mode: this.control.mode });
  }

  async setMode(mode: unknown): Promise<void> {
    if (!BATTERY_MODES.includes(mode as BatteryMode))
      throw new EssError("control", `Unknown battery mode ${String(mode)}`);
    if (this.controllable === false)
      throw new EssError("control", `Battery control needs PMS build ${CONTROL_MIN_BUILD}`);
    const soc = this.soc ?? (await this.readSoc());
    await this.control.set(mode as BatteryMode, soc);
    await this.ctx.addon.kv.set(modeKey(this.ctx.id), mode);
  }

  stop(): void {
    this.control.stop();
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
