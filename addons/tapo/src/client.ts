// Tapo-Steckdose: Zustand und Leistung lesen, schalten (KLAP oder TPAP).
// Übernommen aus evcc-addon-switches-tapo (src/server/tapo/client.ts); angepasst: Sitzung über
// `openSession` (Protokollwahl), Zeit über die Core-Uhr, Geräteangaben für „Verbindung testen“,
// MAC als Kennung und Schutzabschaltungen aus `get_device_info`
import { changeLog, type ChangeLog, type Logger } from "@voltgate/sdk/worker";
import { errorMessage, isRecord, TapoTransportError } from "./errors.js";
import { LoginGuard } from "./login-guard.js";
import { openSession } from "./protocol.js";
import type { ProtocolName, SessionOptions, TapoSession } from "./session.js";

export interface DeviceState {
  on: boolean;
  /** Leistung in W, null ohne Messung */
  power: number | null;
  hasMeter: boolean;
  /** MAC aus `get_device_info`; `null`, wenn sie fehlt */
  mac: string | null;
}

export interface DeviceInfo {
  model: string;
  name: string;
  firmware: string;
  mac: string | null;
}

/** Fehler des Geräts mit verständlicher Meldung für Gerätestatus und Log */
export class DeviceError extends Error {
  override name = "DeviceError";

  constructor(
    message: string,
    readonly kind: TapoTransportError["kind"] | "device" = "device",
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Schutzabschaltung des Geräts; `values` = gemeldete Schutzfelder (fürs Log) */
export class ProtectionError extends DeviceError {
  override name = "ProtectionError";

  constructor(readonly values: Record<string, unknown>) {
    super("tapo.status.protection");
  }
}

/** Fehlercode in der Antwort der Tapo-Firmware */
export class TapoStatusError extends Error {
  override name = "TapoStatusError";

  constructor(
    readonly method: string,
    readonly code: number,
  ) {
    super(`Tapo error ${code} in ${method}`);
  }
}

export interface TapoClientOptions extends Omit<SessionOptions, "timeoutMs"> {
  timeoutMs?: number;
  /** Zuletzt erkanntes Protokoll (aus dem KV), wird zuerst versucht */
  protocol?: ProtocolName;
  /** Meldet ein (neu) erkanntes Protokoll */
  onProtocol?: (protocol: ProtocolName) => void;
  /** Nach jeder erfolgreichen Anmeldung, auch bei unverändertem Protokoll */
  onLogin?: () => void;
  /** Debug-Zeilen zu Sitzung und Messung; ohne nichts */
  logger?: Logger;
}

const TIMEOUT_MS = 5000;
/** Sitzung abgelaufen bzw. Kommunikationsfehler: neu anmelden und einmal wiederholen */
const SESSION_CODES = new Set([9999, 1003]);
/** Gerät ohne Messung (P100): ältere Firmware -1001, neuere (z. B. 1.4.6) -1002 „unbekannte Methode“ */
const NO_METER_CODES = new Set([-1001, -1002]);

export class TapoClient {
  private session: TapoSession | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private protocolName: ProtocolName | undefined;
  private readonly changes: ChangeLog | null;
  private readonly guard: LoginGuard;

  constructor(private readonly opts: TapoClientOptions) {
    this.protocolName = opts.protocol;
    this.changes = opts.logger ? changeLog(opts.logger) : null;
    this.guard = new LoginGuard(opts.logger);
  }

  /** Protokoll der aktuellen bzw. letzten Sitzung */
  get protocol(): ProtocolName | undefined {
    return this.protocolName;
  }

  /**
   * `withMeter` = `false`: ohne `get_energy_usage` (Verbindung ohne `meter.power@1`). Eine
   * Schutzabschaltung wirft `ProtectionError`
   */
  getState(withMeter = true): Promise<DeviceState> {
    return this.run(async () => {
      const info = await this.call("get_device_info");
      if (typeof info.device_on !== "boolean") {
        throw new DeviceError("get_device_info without device_on");
      }
      const protection = protectionOf(info);
      if (protection) throw new ProtectionError(protection);
      const power = withMeter ? await this.readPower() : { power: null, hasMeter: false };
      return { on: info.device_on, mac: macOf(info), ...power };
    });
  }

  /** Misst die Steckdose? (`get_energy_usage` ohne Fehler -1001/-1002) */
  measures(): Promise<boolean> {
    return this.run(async () => (await this.energyUsage()) !== null);
  }

  setOn(on: boolean): Promise<void> {
    return this.run(async () => {
      await this.call("set_device_info", { device_on: on });
    });
  }

  /** Modell, Name (in der App vergeben, Base64) und Firmware */
  deviceInfo(): Promise<DeviceInfo> {
    return this.run(async () => infoOf(await this.call("get_device_info")));
  }

  /**
   * Beendet die Wartezeit nach abgelehnten Anmeldungen („Verbindung testen“). In der Reihe der
   * Anfragen, damit eine laufende Abfrage den nächsten Versuch nicht wieder sperrt
   */
  releaseLogin(): Promise<void> {
    return this.run(() => Promise.resolve(this.guard.release()));
  }

  /**
   * Leistung in W: `current_power` (mW) aus `get_energy_usage`, fehlt es (z. B. P304M), aus
   * `get_current_power` (W). Ohne beide wirft es, statt 0 W zu melden.
   */
  private async readPower(): Promise<Pick<DeviceState, "power" | "hasMeter">> {
    const usage = await this.energyUsage();
    if (usage === null) return { power: null, hasMeter: false };
    if (typeof usage.current_power === "number") {
      this.changes?.debug("tapo power source", { source: "get_energy_usage" });
      return { power: usage.current_power / 1000, hasMeter: true };
    }
    this.changes?.debug("tapo power source", { source: "get_current_power" });
    return { power: await this.currentPower(), hasMeter: true };
  }

  /** Antwort von `get_energy_usage`; `null` = Gerät ohne Messung (Fehler -1001/-1002) */
  private async energyUsage(): Promise<Record<string, unknown> | null> {
    try {
      return await this.call("get_energy_usage");
    } catch (err) {
      if (err instanceof TapoStatusError && NO_METER_CODES.has(err.code)) return null;
      throw err;
    }
  }

  /** `get_current_power` in W; ein Fehlercode des Geräts oder ein fehlendes Feld wirft */
  private async currentPower(): Promise<number> {
    let result: Record<string, unknown> = {};
    try {
      result = await this.call("get_current_power");
    } catch (err) {
      if (!(err instanceof TapoStatusError)) throw err;
    }
    if (typeof result.current_power === "number") return result.current_power;
    throw new DeviceError("no current_power in get_energy_usage or get_current_power");
  }

  /** Anfrage mit einmaliger Wiederholung nach Neu-Anmeldung */
  private async call(method: string, params?: unknown): Promise<Record<string, unknown>> {
    try {
      return await this.attempt(method, params);
    } catch (err) {
      if (!isSessionError(err)) throw err;
      const code = err instanceof TapoStatusError ? err.code : 403;
      this.opts.logger?.debug("tapo session rejected", { method, code });
      this.session = null;
    }
    return this.attempt(method, params);
  }

  private async attempt(method: string, params?: unknown): Promise<Record<string, unknown>> {
    const session = await this.ensureSession();
    const payload = { method, ...(params ? { params } : {}), requestTimeMils: this.opts.now() };
    let response: Record<string, unknown>;
    try {
      response = await session.request(payload);
    } catch (err) {
      // Nach Netz- oder Protokollfehlern kann die Sequenz nicht mehr passen
      this.session = null;
      throw err;
    }
    return resultOf(method, response);
  }

  private async ensureSession(): Promise<TapoSession> {
    if (this.session && !this.session.expired) return this.session;
    this.session = null;
    const session = await this.signIn();
    if (session.protocol !== this.protocolName) this.opts.onProtocol?.(session.protocol);
    this.protocolName = session.protocol;
    this.session = session;
    this.opts.onLogin?.();
    return session;
  }

  /** Anmeldung; nach einer Ablehnung wartet die nächste (`LoginGuard`) */
  private async signIn(): Promise<TapoSession> {
    this.guard.check(this.opts.now());
    const options = { ...this.opts, timeoutMs: this.opts.timeoutMs ?? TIMEOUT_MS };
    try {
      const session = await openSession(options, this.protocolName, this.opts.logger);
      this.guard.succeeded();
      return session;
    } catch (err) {
      this.guard.failed(err, this.opts.now());
      throw err;
    }
  }

  /** Sequenznummern verlangen eine Anfrage nach der anderen; Fehler werden zu DeviceError */
  private run<T>(task: () => Promise<T>): Promise<T> {
    const wrapped = async () => {
      try {
        return await task();
      } catch (err) {
        throw toDeviceError(err);
      }
    };
    const result = this.queue.then(wrapped, wrapped);
    this.queue = result.catch(() => undefined);
    return result;
  }
}

function infoOf(info: Record<string, unknown>): DeviceInfo {
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const name = Buffer.from(text(info.nickname), "base64").toString("utf8");
  const firmware = text(info.fw_ver).split(" ")[0] ?? "";
  return { model: text(info.model) || "Tapo", name, firmware, mac: macOf(info) };
}

function macOf(info: Record<string, unknown>): string | null {
  return typeof info.mac === "string" && info.mac !== "" ? info.mac : null;
}

const PROTECTION_FIELDS = [
  "overheated",
  "overheat_status",
  "power_protection_status",
  "overcurrent_status",
] as const;

/** Gemeldete Schutzfelder bei einer Schutzabschaltung, sonst `null`; fehlende Felder = unbekannt */
export function protectionOf(info: Record<string, unknown>): Record<string, unknown> | null {
  const overheat = info.overheat_status;
  const tripped =
    info.overheated === true ||
    (overheat !== undefined && overheat !== null && overheat !== "normal") ||
    info.power_protection_status === "overloaded" ||
    info.overcurrent_status === "lifted";
  if (!tripped) return null;
  return Object.fromEntries(
    PROTECTION_FIELDS.filter((key) => key in info).map((k) => [k, info[k]]),
  );
}

function resultOf(method: string, response: Record<string, unknown>): Record<string, unknown> {
  const code = typeof response.error_code === "number" ? response.error_code : 0;
  if (code !== 0) throw new TapoStatusError(method, code);
  return isRecord(response.result) ? response.result : {};
}

function isSessionError(err: unknown): boolean {
  if (err instanceof TapoTransportError) return err.kind === "forbidden";
  return err instanceof TapoStatusError && SESSION_CODES.has(err.code);
}

function toDeviceError(err: unknown): DeviceError {
  if (err instanceof DeviceError) return err;
  if (err instanceof TapoTransportError) {
    const prefix = err.kind === "network" ? "Plug not reachable: " : "";
    return new DeviceError(`${prefix}${err.message}`, err.kind, { cause: err });
  }
  return new DeviceError(errorMessage(err), "device", { cause: err });
}
