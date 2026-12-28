// Gerätetyp `tapo-plug`: Schalten (P100/P105) und Leistung (P110/P115), erkannt beim Test; das
// erkannte Protokoll und die E-Mail des zuletzt angemeldeten Kontos liegen im KV. Kennung ist die
// MAC aus jeder Abfrage, eine Schutzabschaltung der Steckdose ist der Status `error`
import {
  polledDevice,
  type DeviceContext,
  type DeviceType,
  type TestResult,
} from "@voltgate/sdk/worker";
import { DeviceError, TapoClient, type DeviceInfo } from "./client.js";
import { errorMessage } from "./errors.js";
import { normalizeMac, protectionLogged, reportMac } from "./identity.js";
import type { ProtocolName } from "./session.js";

/** Als Typ-Alias, damit er zu `SettingValues` passt */
export type TapoConfig = {
  host: string;
  port?: number;
  email: string;
  password: string;
  /** Abfrageintervall in s */
  pollInterval?: number;
};

const DEFAULT_POLL_S = 5;

/**
 * KV-Schlüssel der E-Mail des zuletzt erfolgreich angemeldeten TP-Link-Kontos; Vorbelegung für Funde
 * der Discovery (nur Admins sehen sie). Das Passwort wird nie gespeichert
 */
export const EMAIL_KEY = "account.email";

/** KV-Schlüssel des erkannten Protokolls eines Geräts */
export function protocolKey(deviceId: string): string {
  return `protocol.${deviceId}`;
}

export function addressOf({ host, port }: Pick<TapoConfig, "host" | "port">): string {
  const name = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return port === undefined || port === 80 ? name : `${name}:${port}`;
}

async function clientOf(ctx: DeviceContext, config: TapoConfig): Promise<TapoClient> {
  const stored = await ctx.addon.kv.get<ProtocolName>(protocolKey(ctx.id));
  return new TapoClient({
    ...{ address: addressOf(config), email: config.email, password: config.password },
    now: () => ctx.clock.now(),
    protocol: stored,
    onProtocol: (protocol) => rememberProtocol(ctx, protocol),
    onLogin: () => rememberEmail(ctx, config.email),
    logger: ctx.logger,
  });
}

/** Fehlergrenze: das KV ist nur ein Hinweis für den nächsten Start */
function rememberProtocol(ctx: DeviceContext, protocol: ProtocolName): void {
  ctx.logger.info("tapo protocol detected", { protocol });
  ctx.addon.kv
    .set(protocolKey(ctx.id), protocol)
    .catch((err: unknown) =>
      ctx.logger.warn("storing tapo protocol failed", { error: errorMessage(err) }),
    );
}

/** Merkt sich die E-Mail, nur wenn sie sich ändert; Fehlergrenze wie `rememberProtocol` */
function rememberEmail(ctx: DeviceContext, email: string): void {
  const store = async () => {
    if ((await ctx.addon.kv.get<string>(EMAIL_KEY)) === email) return;
    await ctx.addon.kv.set(EMAIL_KEY, email);
  };
  // Die E-Mail steht nie im Log, auch nicht in der Fehlermeldung
  store().catch((err: unknown) =>
    ctx.logger.warn("storing tapo account failed", { error: errorMessage(err) }),
  );
}

export const tapoPlug: DeviceType<TapoConfig> = {
  async create(ctx, config) {
    const client = await clientOf(ctx, config);
    const measures = ctx.provides.includes("meter.power@1");
    const read = protectionLogged(ctx.logger, () => client.getState(measures));
    const poll = async () => {
      const state = await read();
      reportMac(ctx, state.mac);
      ctx.publish("switch@1", { on: state.on });
      if (state.power !== null) ctx.publish("meter.power@1", { power: state.power });
    };
    const intervalMs = (config.pollInterval ?? DEFAULT_POLL_S) * 1000;
    return polledDevice(ctx, intervalMs, poll, (refresh) => ({
      command: async (_capability, _name, args) => {
        await client.setOn(args.on === true);
        await refresh();
      },
      test: () => testConnection(client),
    }));
  },
};

/** Klartext-Modell: `P110` → „Tapo P110“, höchstens 80 Zeichen */
export function modelName(model: string): string {
  return (model.startsWith("Tapo") ? model : `Tapo ${model}`).slice(0, 80);
}

/**
 * „Verbindung testen“: Modell, Firmware, Protokoll, Kennung und ob die Steckdose misst; eine
 * Schutzabschaltung lässt den Test nicht scheitern. Meldet sich auch während der Wartezeit an
 */
export async function testConnection(client: TapoClient): Promise<TestResult> {
  try {
    const [, info] = await Promise.all([client.releaseLogin(), client.deviceInfo()]);
    return okResult(info, await client.measures(), client.protocol ?? "?");
  } catch (err) {
    const key = err instanceof DeviceError && err.kind === "auth" ? "auth" : "failed";
    return {
      ok: false,
      message: { key: `tapo.test.${key}`, params: { error: errorMessage(err) } },
    };
  }
}

function okResult({ mac, ...info }: DeviceInfo, hasMeter: boolean, protocol: string): TestResult {
  const params = { model: info.model, protocol, firmware: info.firmware };
  const provides = hasMeter ? ["switch@1", "meter.power@1"] : ["switch@1"];
  const message = { key: "tapo.test.ok", params };
  const result = { ok: true, message, provides, model: modelName(info.model) };
  const identity = normalizeMac(mac);
  const details = { ...info, protocol };
  return identity === null ? { ...result, details } : { ...result, details, identity };
}
