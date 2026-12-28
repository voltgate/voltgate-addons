// Gerätetyp `shelly`: Steckdosen, Relais und Zähler; Fähigkeiten aus dem Verbindungstest, Kennung
// ist die MAC aus jeder Abfrage, eine Schutzabschaltung am Gerät ist der Status `error`
import {
  changeLog,
  polledDevice,
  type ChangeLog,
  type DeviceContext,
  type DeviceType,
  type Logger,
  type PolledExtras,
  type TestResult,
} from "@voltgate/sdk/worker";
import { ShellyClient, ShellyError, type ShellyInfo } from "./client.js";
import { detect, METER, SWITCH, type Detected, type DetectError } from "./detect.js";
import { normalizeMac, protectionLogged, reportMac } from "./identity.js";
import {
  macOf,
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

export function clientOf(config: ShellyConfig, logger?: Logger): ShellyClient {
  return new ShellyClient({
    host: config.host,
    port: config.port ?? 80,
    user: config.user || "admin",
    password: config.password ?? "",
    ...(logger ? { logger } : {}),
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

/** Ein Typ für Steckdosen, Relais und Zähler; was die Verbindung kann, steht in `ctx.provides` */
export const shelly: DeviceType<ShellyConfig> = {
  create(ctx, config) {
    const client = clientOf(config, ctx.logger);
    const channel = config.channel ?? 0;
    const test = () => testConnection(client, channel, ctx.logger);
    if (!ctx.provides.includes(SWITCH)) return meterDevice(ctx, config, client, test);
    const standby = config.standbyPower ?? 0;
    const measures = ctx.provides.includes(METER);
    const read = protectionLogged(ctx.logger, () => readSwitch(client, channel));
    const changes = changeLog(ctx.logger);
    const poll = async () => publishSwitch(ctx, await read(), measures ? standby : null, changes);
    return polled(ctx, config, poll, (refresh) => ({
      command: async (_capability, _name, args) => {
        await setSwitch(client, channel, args.on === true);
        await refresh();
      },
      test,
    }));
  },
};

/** Nur messen (Zähler oder Schalter ohne `switch@1`): ruft nie `Switch.GetStatus` */
function meterDevice(
  ctx: DeviceContext,
  config: ShellyConfig,
  client: ShellyClient,
  test: () => Promise<TestResult>,
) {
  const read = () => readMeter(client, config.channel ?? 0);
  const logFlags = flagsLogged(ctx.logger);
  const poll = async () => {
    const reading = await read();
    logFlags(reading.flags);
    publishMeter(ctx, reading);
  };
  return polled(ctx, config, poll, () => ({ test }));
}

/** `standby` = `null`: die Verbindung misst nicht (kein `meter.power@1`) */
function publishSwitch(
  ctx: DeviceContext,
  reading: SwitchReading,
  standby: number | null,
  changes: ChangeLog,
): void {
  reportMac(ctx, reading.mac);
  ctx.publish(SWITCH, { on: reading.on });
  if (reading.power === null || standby === null) return;
  // Erklärt 0 W trotz Last: Zeile nur, wenn die Unterdrückung beginnt oder endet
  const suppressed = reading.power <= standby && reading.power > 0;
  const fields = { suppressed, power: reading.power, standby };
  if (standby > 0) changes.debug("shelly standby", fields, { state: suppressed });
  const power = reading.power <= standby ? 0 : reading.power;
  ctx.publish(METER, { power, ...defined({ energyImport: reading.energy }) });
}

function publishMeter(ctx: DeviceContext, reading: MeterReading): void {
  reportMac(ctx, reading.mac);
  const { energyImport, energyExport } = reading;
  ctx.publish(METER, {
    power: reading.power,
    ...defined({ energyImport, energyExport }),
  });
}

/** Hinweise des Zählers: eine Zeile, wenn sie beginnen oder sich ändern, eine am Ende */
function flagsLogged(logger: Logger): (flags: string[]) => void {
  const changes = changeLog(logger);
  let active = false;
  return (flags) => {
    const options = { key: "flags", state: flags };
    if (flags.length > 0) changes.warn("shelly meter flags", { flags: flags.join(", ") }, options);
    else if (active) changes.info("shelly meter flags cleared", {}, options);
    active = flags.length > 0;
  };
}

/** Nur Werte, die das Gerät liefert */
function defined(values: Record<string, number | null>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(values).filter((entry): entry is [string, number] => entry[1] !== null),
  );
}

/** „Verbindung testen“: Geräteangaben, Status und Erkennung; Fehler sind das erwartete Ergebnis */
export async function testConnection(
  client: ShellyClient,
  channel: number,
  logger?: Logger,
): Promise<TestResult> {
  try {
    const info = await client.deviceInfo();
    const status = await statusOf(client, info);
    const found = detect(info, status, channel);
    logger?.debug("shelly detected", detectedFields(info, found, channel));
    const result = resultOf(info, found, channel);
    const identity = normalizeMac(macOf(info.gen, status) ?? info.mac);
    return result.ok && identity !== null ? { ...result, identity } : result;
  } catch (err) {
    const key = err instanceof ShellyError && err.kind === "auth" ? "auth" : "failed";
    const error = err instanceof Error ? err.message : String(err);
    return { ok: false, message: { key: `shelly.test.${key}`, params: { error } } };
  }
}

function detectedFields(info: ShellyInfo, found: Detected | DetectError, channel: number) {
  const base = { gen: info.gen, channel };
  if ("error" in found) return { ...base, error: found.error };
  return { ...base, channels: found.channels, provides: found.provides.join(",") };
}

function statusOf(client: ShellyClient, info: ShellyInfo): Promise<Record<string, unknown>> {
  return info.gen >= 2 ? client.rpc("Shelly.GetStatus") : client.get("/status");
}

function resultOf(info: ShellyInfo, found: Detected | DetectError, channel: number): TestResult {
  if ("error" in found) {
    if (found.error === "unsupported")
      return { ok: false, message: { key: "shelly.test.unsupported" } };
    const params = { channel, channels: found.channels };
    return { ok: false, message: { key: "shelly.test.channel", params } };
  }
  const { provides, channels, model } = found;
  const params = { model, channels, gen: info.gen, fw: info.fw };
  return { ok: true, message: { key: "shelly.test.ok", params }, provides, model };
}
