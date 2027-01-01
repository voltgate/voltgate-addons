// Lädt den Stand aus der Core-API. Aus der Konfiguration eines Tibber Pulse bleibt nur die Art der
// Verbindung, denn sie enthält Zugangsdaten.
import type {
  AddonList,
  AssetList,
  DeviceInfo,
  DeviceList,
  LogLevelStatus,
  ShadowStatus,
  StrategyList,
  SystemSettings,
} from "@voltgate/sdk/schema";
import type { ViewContext } from "@voltgate/sdk/view";
import type { Facts, PulseFact } from "../steps.js";
import type { ProgressInfo } from "../types.js";

const PULSE_TYPE = "tibber-pulse";
const NOTIFY_ADDON = "notify";

/** Alles außer `importedAt`, das meldet der Ablauf des Imports selbst */
export type CoreFacts = Omit<Facts, "importedAt">;

export async function loadFacts(ctx: ViewContext): Promise<CoreFacts> {
  const [system, { assets }, { devices }, control, { addons }] = await Promise.all([
    ctx.api<SystemSettings>("/api/v1/settings/system"),
    ctx.api<AssetList>("/api/v1/assets"),
    ctx.api<DeviceList>("/api/v1/devices"),
    loadControl(ctx),
    ctx.api<AddonList>("/api/v1/addons"),
  ]);
  const named = (fn: string) => assets.filter((a) => a.function === fn).map((a) => a.name);
  return {
    ...control,
    located: system.latitude !== undefined && system.longitude !== undefined,
    timezone: system.timezone,
    ...{ grid: named("grid"), consumers: named("consumer") },
    pulses: await loadPulses(ctx, devices, assets),
    notify: addons.some((addon) => addon.id === NOTIFY_ADDON && addon.enabled),
  };
}

/** Regelung und eigener Fortschritt */
async function loadControl(ctx: ViewContext) {
  const [{ strategies }, shadow, logLevel, { now, ...progress }] = await Promise.all([
    ctx.api<StrategyList>("/api/v1/strategies"),
    ctx.api<ShadowStatus>("/api/v1/control/shadow"),
    ctx.api<LogLevelStatus>("/api/v1/system/log-level"),
    ctx.api<ProgressInfo>("progress"),
  ]);
  const active = strategies.filter((s) => s.running && s.enabledTargets.length > 0);
  return { strategies: active.map((s) => s.name), shadow, logLevel, progress, now };
}

function loadPulses(
  ctx: ViewContext,
  devices: readonly DeviceInfo[],
  assets: AssetList["assets"],
): Promise<PulseFact[]> {
  const pulses = devices.filter((device) => device.type === PULSE_TYPE);
  return Promise.all(
    pulses.map(async ({ id, name }) => ({
      ...{ name, asset: assets.find((asset) => asset.device === id)?.id ?? null },
      connection: await connectionOf(ctx, id),
    })),
  );
}

/** Ohne Antwort (z. B. Addon `tibber` fehlt) ist nur dieser Schritt nicht prüfbar, die Seite geht weiter */
async function connectionOf(ctx: ViewContext, id: string): Promise<PulseFact["connection"]> {
  try {
    const { config } = await ctx.api<{ config: Record<string, unknown> }>(
      `/api/v1/devices/${id}/config`,
    );
    const { connection } = config;
    return connection === "bridge" || connection === "cloud" ? connection : null;
  } catch {
    return null;
  }
}
