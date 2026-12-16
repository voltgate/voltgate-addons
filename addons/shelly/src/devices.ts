// Gerätetypen `shelly` (Schalter mit Messung) und `shelly-meter` (nur Messung)
import {
  polledDevice,
  type DeviceContext,
  type DeviceType,
  type PolledExtras,
  type TestResult,
} from "@voltgate/sdk/worker";
import { ShellyClient, ShellyError, type ShellyInfo } from "./client.js";
import {
  readMeter,
  readSwitch,
  setSwitch,
  type MeterReading,
  type SwitchReading,
} from "./readings.js";

/** Als Typ-Alias, damit er zu `SettingValues` passt */
export type ShellyConfig = {
  host: string;
  port?: number;
  channel?: number;
  user?: string;
  password?: string;
  /** Abfrageintervall in s */
  pollInterval?: number;
  /** Leistung bis zu diesem Wert (W) gilt als 0 W */
  standbyPower?: number;
};

const DEFAULT_POLL_S = 5;

export function clientOf(config: ShellyConfig): ShellyClient {
  return new ShellyClient({
    host: config.host,
    port: config.port ?? 80,
    user: config.user || "admin",
    password: config.password ?? "",
  });
}

function polled(
  ctx: DeviceContext,
  config: ShellyConfig,
  poll: () => Promise<void>,
  extras?: PolledExtras,
) {
  return polledDevice(ctx, (config.pollInterval ?? DEFAULT_POLL_S) * 1000, poll, extras);
}

export const shellySwitch: DeviceType<ShellyConfig> = {
  create(ctx, config) {
    const client = clientOf(config);
    const channel = config.channel ?? 0;
    const standby = config.standbyPower ?? 0;
    const read = () => readSwitch(client, channel);
    const poll = async () => publishSwitch(ctx, await read(), standby);
    return polled(ctx, config, poll, (refresh) => ({
      command: async (_capability, _name, args) => {
        await setSwitch(client, channel, args.on === true);
        await refresh();
      },
      test: () => testConnection(client, read),
    }));
  },
};

export const shellyMeter: DeviceType<ShellyConfig> = {
  create(ctx, config) {
    const client = clientOf(config);
    const read = () => readMeter(client, config.channel ?? 0);
    const poll = async () => publishMeter(ctx, await read());
    return polled(ctx, config, poll, () => ({ test: () => testConnection(client, read) }));
  },
};

function publishSwitch(ctx: DeviceContext, reading: SwitchReading, standby: number): void {
  ctx.publish("switch@1", { on: reading.on });
  if (reading.power === null) return;
  const power = reading.power <= standby ? 0 : reading.power;
  ctx.publish("meter.power@1", { power, ...defined({ energyImport: reading.energy }) });
}

function publishMeter(ctx: DeviceContext, reading: MeterReading): void {
  const { energyImport, energyExport } = reading;
  ctx.publish("meter.power@1", {
    power: reading.power,
    ...defined({ energyImport, energyExport }),
  });
}

/** Nur Werte, die das Gerät liefert */
function defined(values: Record<string, number | null>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(values).filter((entry): entry is [string, number] => entry[1] !== null),
  );
}

/** „Verbindung testen“: Geräteangaben und eine Abfrage; Fehler sind das erwartete Ergebnis */
export async function testConnection(
  client: ShellyClient,
  read: () => Promise<unknown>,
): Promise<TestResult> {
  try {
    const info = await client.deviceInfo();
    await read();
    return { ok: true, message: { key: "shelly.test.ok", params: testParams(info) } };
  } catch (err) {
    const key = err instanceof ShellyError && err.kind === "auth" ? "auth" : "failed";
    const error = err instanceof Error ? err.message : String(err);
    return { ok: false, message: { key: `shelly.test.${key}`, params: { error } } };
  }
}

function testParams(info: ShellyInfo): Record<string, string | number> {
  return { model: info.app || info.model, gen: info.gen, fw: info.fw };
}
