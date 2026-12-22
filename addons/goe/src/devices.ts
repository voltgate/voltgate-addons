// Gerätetyp `goe-charger`: Freigabe (`frc`), Ladestrom (`amp`, nur ganze Ampere in `mca`…`ama`),
// Phasen (`psm`, nur wenn der Test sie erkannt hat) und Zähler; Kennung ist die Seriennummer `sse`
import {
  polledDevice,
  type DeviceContext,
  type DeviceType,
  type TestResult,
} from "@voltgate/sdk/worker";
import { GoeClient, GoeError, type GoeStatus } from "./client.js";
import { FORCE_OFF, FORCE_ON, parseStatus, PHASES_PSM, STATUS_KEYS } from "./readings.js";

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
  create(ctx, config) {
    const client = clientOf(config);
    const phases = ctx.provides.includes(PHASES);
    let last: GoeStatus | null = null;
    const poll = async () => publish(ctx, (last = await client.status(STATUS_KEYS)), phases);
    const intervalMs = (config.pollInterval ?? DEFAULT_POLL_S) * 1000;
    return polledDevice(ctx, intervalMs, poll, (refresh) => ({
      command: async (capability, name, args) => {
        const status = last ?? (await client.status(STATUS_KEYS));
        await client.set(commandValues(capability, name, args, status));
        await refresh();
      },
      test: () => testConnection(client),
    }));
  },
};

const PHASES = "charger.phases@1";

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
