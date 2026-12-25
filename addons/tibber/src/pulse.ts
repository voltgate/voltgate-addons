// Gerätetyp `tibber-pulse`: Zugang über die Bridge im lokalen Netz (SML) oder die Tibber-Cloud
// (WebSocket), Feld `connection`; beide melden das Netz als meter.power@1 (positiv = Bezug)
import {
  changeLog,
  failureLog,
  polledDevice,
  type DeviceContext,
  type DeviceHandle,
  type DeviceType,
  type FailureLog,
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

/** Zeitpunkt der Messung aus `timestamp`; ungültig oder fehlend → ohne (der Core nimmt jetzt) */
export function measuredAt(live: LiveMeasurement): { ts: number } | undefined {
  const ts = typeof live.timestamp === "string" ? Date.parse(live.timestamp) : NaN;
  return Number.isFinite(ts) ? { ts } : undefined;
}

/** Ab so viel Abstand zur Uhr gilt eine Messung der Cloud im Log als verspätet */
export const LIVE_DELAY_MS = 10_000;

function liveListener(ctx: DeviceContext, config: PulseCloudConfig): LiveListener {
  const changes = changeLog(ctx.logger);
  return {
    homeId: config.homeId || undefined,
    onData: (live) => {
      // Verspätete Messungen tragen ihren Zeitpunkt, damit sie im Core nicht als aktuell gelten
      const at = measuredAt(live);
      if (at) {
        const lagMs = ctx.clock.now() - at.ts;
        const delayed = lagMs > LIVE_DELAY_MS;
        changes.debug("tibber live delay", { delayed, lagMs }, { state: delayed });
      }
      ctx.publish("meter.power@1", meterOfLive(live), at);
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
    ...{ nodeId: config.nodeId ?? 1, clock: ctx.clock, logger: ctx.logger },
  });
  const repeats = new RepeatWatch(ctx);
  const changes = changeLog(ctx.logger);
  const poll = async () => {
    const { power, energyImport, energyExport, raw, path, crcErrors } = await bridge.read();
    changes.debug("tibber bridge path", { path });
    changes.debug("tibber sml crc errors", { crcErrors }, { state: crcErrors > 0 });
    if (!repeats.fresh(raw)) return;
    const energies = Object.entries({ energyImport, energyExport }).filter(([, v]) => v !== null);
    ctx.publish("meter.power@1", { power, ...Object.fromEntries(energies) });
  };
  const intervalMs = (config.pollInterval ?? DEFAULT_POLL_S) * 1000;
  return polledDevice(ctx, intervalMs, poll, () => ({ test: () => testBridge(bridge) }));
}

/** Ab so langer Wiederholung desselben Telegramms gilt die Bridge als hängend (Beginn und Ende geloggt) */
export const REPEAT_WARN_MS = 30_000;

/**
 * Byte-gleiche Antworten der Bridge: Der Zähler hat noch kein neues Telegramm gesendet (normal, viele
 * senden seltener als alle 2 s) oder der Lesekopf hängt. Gemeldet wird nur ein neues Telegramm; so
 * altert der Wert im Core, statt als aktuell zu gelten.
 */
export class RepeatWatch {
  private last: Uint8Array | null = null;
  private freshAt = 0;
  private readonly repeats: FailureLog;

  constructor(private readonly ctx: DeviceContext) {
    const resumed = "tibber bridge telegrams resumed";
    this.repeats = failureLog(ctx.logger, "tibber bridge repeats telegram", resumed);
  }

  /** `true` = neues Telegramm, melden */
  fresh(raw: Uint8Array): boolean {
    const now = this.ctx.clock.now();
    const seconds = Math.round((now - this.freshAt) / 1000);
    if (this.last !== null && Buffer.from(raw).equals(this.last)) {
      if (now - this.freshAt >= REPEAT_WARN_MS)
        this.repeats.failed("same telegram from the meter", { seconds });
      return false;
    }
    this.repeats.recovered({ seconds });
    this.last = raw;
    this.freshAt = now;
    return true;
  }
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
