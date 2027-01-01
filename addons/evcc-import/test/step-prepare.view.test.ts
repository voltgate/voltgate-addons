// Schritte 1 bis 3: fehlende Angaben, Links, Vergleich und Log-Level
import type { RenderedView } from "@voltgate/sdk/testing";
import "@voltgate/ui";
import { afterEach, describe, expect, it } from "vitest";
import "../src/views/step-compare.js";
import "../src/views/step-prepare.js";
import { buttonOf, DAY, LIVE, NOW, renderStep, SHADOW, writes } from "./guide-fixtures.js";

let view: RenderedView<HTMLElement>;
afterEach(() => view.remove());

const checks = () =>
  [...view.root.querySelectorAll<HTMLElement>(".check")].map(
    (line) => `${line.dataset.ok} ${line.textContent?.trim()}`,
  );

describe("Schritt 1: voltgate einrichten", () => {
  it("nennt, was da ist und was fehlt", async () => {
    view = await renderStep("evcc-import-prepare", 1, { located: false, consumers: [] });
    expect(checks()).toEqual([
      "false Standort: fehlt noch (Zeitzone Europe/Berlin)",
      "true Netzanschluss: Netz",
      "false Verbraucher: fehlen noch",
      "false Strategien: keine aktiv",
    ]);
  });

  it("führt zu Standort, Geräten, Strategien und Einstellungen", async () => {
    view = await renderStep("evcc-import-prepare", 1, {});
    for (const button of view.root.querySelectorAll<HTMLElement>("voltgate-button")) button.click();
    expect(view.ctx.navigated).toEqual([
      "/house/location",
      "/devices/new",
      "/addons/strategies",
      "/settings",
    ]);
  });
});

describe("Schritt 2: Tibber Pulse umstellen", () => {
  it("ist ohne Pulse nicht nötig", async () => {
    view = await renderStep("evcc-import-prepare", 2, {});
    expect(view.root.textContent).toContain("Nicht nötig");
  });

  it("führt zum Gerät einer Cloud-Verbindung, ohne Gerät zur Liste", async () => {
    const pulses = [
      { name: "Haus", asset: "netz", connection: "bridge" as const },
      { name: "Alt", asset: "alt", connection: "cloud" as const },
      { name: "Neu", asset: null, connection: null },
    ];
    view = await renderStep("evcc-import-prepare", 2, { pulses });
    expect(checks().map((line) => line.split(" ")[0])).toEqual(["true", "false", "false"]);
    expect(checks()[1]).toContain("auf die Bridge um");
    expect(checks()[2]).toContain("nicht prüfbar");
    expect(buttonOf(view.root, "Haus öffnen")).toBeUndefined();
    buttonOf(view.root, "Alt öffnen").click();
    buttonOf(view.root, "Neu öffnen").click();
    expect(view.ctx.navigated).toEqual(["/devices/alt", "/devices"]);
  });
});

describe("Schritt 3: Entscheidungen vergleichen", () => {
  it("zeigt die Tage als Balken mit Text und öffnet die Entscheidungen", async () => {
    view = await renderStep("evcc-import-compare", 3, { shadow: { ...SHADOW, days: 3 } });
    const bar = view.query('[role="img"]')!;
    expect(bar.getAttribute("aria-label")).toBe("3 von 7 Tagen verglichen");
    expect(bar.querySelectorAll(".full")).toHaveLength(3);
    expect(view.root.textContent).toContain("Schattenbetrieb seit 12.12.2026");
    buttonOf(view.root, "Entscheidungen ansehen").click();
    expect(view.ctx.navigated).toEqual(["/settings/decisions"]);
  });

  it("stellt das ausführliche Log für 7 Tage an", async () => {
    view = await renderStep("evcc-import-compare", 3, {});
    let changed = 0;
    view.el.addEventListener("facts-changed", () => changed++);
    buttonOf(view.root, "Ausführliches Log").click();
    await view.waitFor(() => changed === 1);
    expect(writes(view)).toEqual([
      { path: "/api/v1/system/log-level", body: { level: "debug", duration: "7d" } },
    ]);
  });

  it("nennt das Ende eines laufenden Logs, sonst nur, dass es an ist", async () => {
    const until = NOW + 2 * DAY;
    view = await renderStep("evcc-import-compare", 3, { logLevel: { level: "debug", until } });
    expect(view.text("log-state")).toBe("Ausführliches Log läuft bis 22.12.2026");
    view.remove();
    const logLevel = { level: "debug" as const, until: null };
    view = await renderStep("evcc-import-compare", 3, { logLevel, shadow: LIVE });
    expect(view.text("log-state")).toBe("Ausführliches Log ist an");
    expect(view.query('[role="img"]')).toBeNull();
  });
});
