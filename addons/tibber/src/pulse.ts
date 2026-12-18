// Gerätetyp `tibber-pulse`: Zugang über die Bridge im lokalen Netz (SML) oder die Tibber-Cloud
// (WebSocket), Feld `connection`; beide melden das Netz als meter.power@1 (positiv = Bezug)
import {
  polledDevice,
  type DeviceContext,
  type DeviceHandle,
  type DeviceType,
  type TestResult,
} from "@voltgate/sdk/worker";
import { NoNodeDataError, PulseBridge } from "./bridge.js";
import {
  liveHome,
  LIVE_HOMES_QUERY,
  subscribeLive,
  type LiveHomes,
  type LiveListener,
  type LiveMeasurement,
} from "./live.js";
import { apiOf, failed } from "./tariff.js";

/** Als Typ-Alias, damit er zu `SettingValues` passt */
export type PulseCloudConfig = {
  token: string;
  homeId?: string;
  apiUrl?: string;
};

export type PulseLocalConfig = {
  host: string;
  password: string;
  port?: number;
  nodeId?: number;
  /** Abfrageintervall in s */
  pollInterval?: number;
};

/** Zugang: `bridge` (lokal, Standard) oder `cloud`; die übrigen Felder je nach Zugang */
export type PulseConfig = { connection?: "bridge" | "cloud" } & Partial<PulseCloudConfig> &
  Partial<PulseLocalConfig>;

const DEFAULT_POLL_S = 2;

/** Erkannt beim Test: Netzzähler mit Modell */
const DETECTED = { provides: ["meter.power@1"], model: "Tibber Pulse" };

/** Ein Typ für beide Zugänge; der Core prüft die Pflichtfelder je nach `connection` */
export const tibberPulse: DeviceType<PulseConfig> = {
  create(ctx, config) {
    if (config.connection === "cloud") {
      const { token = "", homeId, apiUrl } = config;
      return pulseCloudDevice(ctx, { token, ...defined({ homeId, apiUrl }) });
    }
    const { host = "", password = "", port, nodeId, pollInterval } = config;
    return pulseLocalDevice(ctx, { host, password, ...defined({ port, nodeId, pollInterval }) });
  },
};

/** Nur gesetzte Werte (exactOptionalPropertyTypes) */
function defined<T extends Record<string, unknown>>(values: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(values).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

/** Leistung = Bezug − Einspeisung; Zählerstände kommen in kWh */
export function meterOfLive(live: LiveMeasurement): Record<string, unknown> {
  const values: Record<string, unknown> = { power: live.power - (live.powerProduction ?? 0) };
  if (typeof live.lastMeterConsumption === "number")
    values.energyImport = live.lastMeterConsumption * 1000;
  if (typeof live.lastMeterProduction === "number")
    values.energyExport = live.lastMeterProduction * 1000;
  const currents = [live.currentL1, live.currentL2, live.currentL3];
  if (currents.every((value) => typeof value === "number")) values.currents = currents;
  return values;
}

function liveListener(ctx: DeviceContext, config: PulseCloudConfig): LiveListener {
  return {
    homeId: config.homeId || undefined,
    onData: (live) => {
      ctx.publish("meter.power@1", meterOfLive(live));
      ctx.status("ok");
    },
    onError: (message) => ctx.status("error", message.slice(0, 500)),
  };
}

export function pulseCloudDevice(ctx: DeviceContext, config: PulseCloudConfig): DeviceHandle {
  let unsubscribe: (() => void) | null = null;
  const listener = liveListener(ctx, config);
  const apiUrl = config.apiUrl || undefined;
  const deps = { clock: ctx.addon.clock, logger: ctx.addon.logger, apiUrl };
  return {
    start: () => void (unsubscribe = subscribeLive(config.token, listener, deps)),
    stop: () => unsubscribe?.(),
    test: () => testPulseCloud(config),
  };
}

/** Prüft Token und ob das Zuhause einen Pulse hat (`realTimeConsumptionEnabled`) */
async function testPulseCloud(config: PulseCloudConfig): Promise<TestResult> {
  try {
    const data = await apiOf(config).query<LiveHomes>(LIVE_HOMES_QUERY);
    const home = liveHome(data.viewer.homes, config.homeId || undefined);
    if (home instanceof Error) return failed(home);
    return { ok: true, message: { key: "tibber.test.pulse", params: { home } }, ...DETECTED };
  } catch (err) {
    return failed(err);
  }
}

export function pulseLocalDevice(ctx: DeviceContext, config: PulseLocalConfig): DeviceHandle {
  const bridge = new PulseBridge({
    ...{ host: config.host, port: config.port ?? 80, password: config.password },
    nodeId: config.nodeId ?? 1,
  });
  const poll = async () => {
    const { power, energyImport, energyExport } = await bridge.read();
    const energies = Object.entries({ energyImport, energyExport }).filter(([, v]) => v !== null);
    ctx.publish("meter.power@1", { power, ...Object.fromEntries(energies) });
  };
  const intervalMs = (config.pollInterval ?? DEFAULT_POLL_S) * 1000;
  return polledDevice(ctx, intervalMs, poll, () => ({ test: () => testBridge(bridge) }));
}

async function testBridge(bridge: PulseBridge): Promise<TestResult> {
  try {
    const { power } = await bridge.read();
    const params = { power: Math.round(power ?? 0) };
    return { ok: true, message: { key: "tibber.test.bridge", params }, ...DETECTED };
  } catch (err) {
    if (err instanceof NoNodeDataError)
      return { ok: false, message: { key: "tibber.test.noNode", params: { node: err.nodeId } } };
    return failed(err);
  }
}
