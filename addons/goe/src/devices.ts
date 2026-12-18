// Gerätetyp `goe-charger`: Freigabe (`frc`), Ladestrom (`amp`), Phasen (`psm`, nur wenn der Test
// sie erkannt hat) und Zähler
import {
  polledDevice,
  type DeviceContext,
  type DeviceType,
  type TestResult,
} from "@voltgate/sdk/worker";
import { GoeClient, GoeError } from "./client.js";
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
    const poll = async () => publish(ctx, await client.status(STATUS_KEYS), phases);
    const intervalMs = (config.pollInterval ?? DEFAULT_POLL_S) * 1000;
    return polledDevice(ctx, intervalMs, poll, (refresh) => ({
      command: async (capability, name, args) => {
        await client.set(commandValues(capability, name, args));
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
  ctx.publish("charger@1", reading.charger);
  ctx.publish("meter.power@1", reading.meter);
  if (phases && reading.phases !== null) ctx.publish(PHASES, { phases: reading.phases });
}

/** Befehl → Schlüssel für `/api/set`; `amp` ist ganzzahlig (uint8) */
export function commandValues(
  capability: string,
  name: string,
  args: Record<string, unknown>,
): Record<string, number> {
  const command = `${capability}/${name}`;
  if (command === "charger@1/enable") return { frc: args.enabled === true ? FORCE_ON : FORCE_OFF };
  if (command === "charger@1/setCurrent") return { amp: Math.round(Number(args.current)) };
  if (command === "charger.phases@1/setPhases" && (args.phases === 1 || args.phases === 3))
    return { psm: PHASES_PSM[args.phases] };
  throw new GoeError("protocol", `Unsupported command ${command}`);
}

/** „Verbindung testen“: Modell, Seriennummer, Firmware und ob die Phasen umschaltbar sind */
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
    return { ok: true, message: { key, params }, provides, model: model.slice(0, 80), details };
  } catch (err) {
    const key = err instanceof GoeError && err.kind === "api" ? "apiOff" : "failed";
    const error = err instanceof Error ? err.message : String(err);
    return { ok: false, message: { key: `goe.test.${key}`, params: { error } } };
  }
}

function text(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "?";
}
