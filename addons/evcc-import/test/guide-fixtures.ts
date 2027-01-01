// Gemeinsame Testdaten des Leitfadens: Angaben für das Modell und Antworten der Core-API
import { loadViewMessages, renderView, type RenderedView } from "@voltgate/sdk/testing";
import type { ViewApiInit } from "@voltgate/sdk/view";
import { resolve } from "node:path";
import type { Facts } from "../src/steps.js";
import type { ImportState, Progress } from "../src/types.js";

export const DAY = 86_400_000;
/** 2026-12-20 12:00 Europe/Berlin */
export const NOW = Date.parse("2026-12-20T11:00:00Z");
export const SHADOW = { dryRun: true, since: NOW - 8 * DAY, endedAt: null, days: 8 };
export const LIVE = { dryRun: false, since: null, endedAt: NOW - DAY / 2, days: 8 };

/** Vollständig eingerichtete Anlage im Schattenbetrieb, evcc läuft noch */
export function facts(patch: Partial<Facts> = {}): Facts {
  return {
    ...{ located: true, timezone: "Europe/Berlin", grid: ["Netz"], consumers: ["Garage"] },
    ...{ strategies: [], pulses: [], shadow: SHADOW, logLevel: { level: "info", until: null } },
    ...{ notify: true, progress: { install: "package", confirmed: {} } },
    ...{ importedAt: null, now: NOW },
    ...patch,
  };
}

export const progress = (
  confirmed: Progress["confirmed"],
  install: Progress["install"] = "package",
) => ({
  ...{ install, confirmed },
});

export const messages = loadViewMessages(resolve(import.meta.dirname, ".."), "evcc-import");

export const EMPTY_IMPORT: ImportState = {
  ...{ version: 0, phase: "empty", file: null, sources: [], error: null, progress: null },
  ...{ report: null, importedAt: null },
};

/** Veränderlicher Stand des Cores hinter `ctx.api` */
export class FakeCore {
  shadow: Facts["shadow"] = SHADOW;
  progress: Progress = { install: "package", confirmed: {} };
  importState = EMPTY_IMPORT;
  located = true;
  devices: { id: number; type: string; name: string }[] = [];
  assets: { id: string; device: number; function: string; name: string }[] = [
    { id: "netz", device: 1, function: "grid", name: "Netz" },
    { id: "garage", device: 2, function: "consumer", name: "Garage" },
  ];
  configs: Record<string, unknown> = {};
  addons = [{ id: "notify", enabled: true }];
  logLevel: { level: string; until: number | null } = { level: "info", until: null };
  /** Pfade, die scheitern */
  failing = new Set<string>();

  readonly respond = (path: string, init?: ViewApiInit): unknown => {
    if (this.failing.has(path)) throw new Error("kaputt");
    if (init?.method && init.method !== "GET") return this.write(path, init.body);
    return this.read(path);
  };

  private read(path: string): unknown {
    const config = /^\/api\/v1\/devices\/(.+)\/config$/.exec(path);
    if (config) {
      if (!(config[1] in this.configs)) throw new Error("device-type-unknown");
      return { config: this.configs[config[1]] };
    }
    const position = this.located ? { latitude: 52.5, longitude: 13.4 } : {};
    return {
      "/api/v1/settings/system": { timezone: "Europe/Berlin", ...position },
      "/api/v1/assets": { assets: this.assets },
      "/api/v1/devices": { devices: this.devices },
      "/api/v1/strategies": { strategies: [] },
      "/api/v1/control/shadow": this.shadow,
      "/api/v1/system/log-level": this.logLevel,
      "/api/v1/addons": { addons: this.addons },
      progress: this.info(),
      state: this.importState,
    }[path];
  }

  private info() {
    return { ...structuredClone(this.progress), now: NOW };
  }

  private write(path: string, body: unknown): unknown {
    if (path === "progress/reset") {
      const { steps } = (body ?? {}) as { steps?: string[] };
      const kept = Object.entries(this.progress.confirmed).filter(
        ([step]) => steps && !steps.includes(step),
      );
      this.progress = { ...this.progress, confirmed: Object.fromEntries(kept) };
      return this.info();
    }
    if (path === "progress") {
      const { step, done, ...rest } = body as { step?: string; done?: boolean };
      const confirmed = { ...this.progress.confirmed, ...(step && { [step]: NOW }) };
      if (step && !done) delete confirmed[step as keyof typeof confirmed];
      this.progress = { ...this.progress, ...rest, confirmed };
      return this.info();
    }
    if (path === "/api/v1/control/settings")
      this.shadow = (body as { dryRun: boolean }).dryRun
        ? { ...SHADOW, since: NOW, days: 0 }
        : { ...LIVE, endedAt: NOW };
    if (path === "/api/v1/system/log-level")
      this.logLevel = { level: "debug", until: NOW + 7 * DAY };
    return {};
  }
}

/** Einen Schritt allein rendern; `core` beantwortet die Anfragen */
export function renderStep(
  tag: string,
  step: number,
  patch: Partial<Facts>,
  api: (path: string, init?: ViewApiInit) => unknown = () => ({}),
): Promise<RenderedView<HTMLElement>> {
  return renderView(tag, { facts: facts(patch), step }, { addon: "evcc-import", messages, api });
}

export const buttonOf = (root: ParentNode, text: string) =>
  [...root.querySelectorAll<HTMLElement & { disabled: boolean }>("voltgate-button")].find((b) =>
    b.textContent?.includes(text),
  )!;

export const commandsIn = (root: ParentNode) =>
  [...root.querySelectorAll("evcc-import-command")].map((el) => el.getAttribute("command"));

/** Schreibende Anfragen */
export const writes = (view: RenderedView<HTMLElement>) =>
  view.ctx.calls
    .filter((call) => (call.init?.method ?? "GET") !== "GET")
    .map(({ path, init }) => ({ path, body: init?.body }));
