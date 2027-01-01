// Rückweg: erst Schattenbetrieb, dann Haken zurück, dann der Befehl zum Starten von evcc
import { renderView, type RenderedView } from "@voltgate/sdk/testing";
import "@voltgate/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../src/views/way-back.js";
import { buttonOf, commandsIn, LIVE, NOW, progress, renderStep, writes } from "./guide-fixtures.js";

const TAG = "evcc-import-back";
const SETTINGS = "/api/v1/control/settings";
const STOPPED = { progress: progress({ stopped: NOW }) };
let view: RenderedView<HTMLElement>;
afterEach(() => {
  view.remove();
  vi.unstubAllGlobals();
});

const start = () => view.query('[data-testid="start-evcc"]');

describe("Rückweg zu evcc", () => {
  it("schaltet erst den Schattenbetrieb ein und setzt dann die Haken zurück", async () => {
    view = await renderStep(TAG, 0, { shadow: LIVE, ...STOPPED });
    expect(start()).toBeNull();
    let changed = 0;
    view.el.addEventListener("facts-changed", () => changed++);
    buttonOf(view.root, "Schattenbetrieb einschalten").click();
    await view.waitFor(() => changed === 1);
    expect(writes(view)).toEqual([
      { path: SETTINGS, body: { dryRun: true } },
      { path: "progress/reset", body: undefined },
    ]);
  });

  it("setzt ohne Schattenbetrieb nichts zurück und zeigt keinen Startbefehl", async () => {
    view = await renderStep(TAG, 0, { shadow: LIVE, ...STOPPED }, () => {
      throw new Error("Core nicht erreichbar");
    });
    buttonOf(view.root, "Schattenbetrieb einschalten").click();
    await view.waitFor(() => view.query('[role="alert"]'));
    expect(writes(view).map((call) => call.path)).toEqual([SETTINGS]);
    expect(start()).toBeNull();
  });

  it("verlangt im Schattenbetrieb zuerst das Zurücksetzen der Haken", async () => {
    view = await renderStep(TAG, 0, STOPPED);
    expect(start()).toBeNull();
    buttonOf(view.root, "Haken zurücksetzen").click();
    await view.waitFor(() => writes(view).length > 0);
    expect(writes(view)).toEqual([{ path: "progress/reset", body: undefined }]);
  });

  it("gibt beim Paket Port 80 frei, bevor evcc-addons startet", async () => {
    view = await renderStep(TAG, 0, {});
    expect(buttonOf(view.root, "Schattenbetrieb einschalten").disabled).toBe(true);
    expect(commandsIn(view.root)).toEqual([
      "sudo systemctl enable --now evcc",
      '"port": 8080',
      "sudo systemctl restart voltgate",
      "sudo systemctl enable --now evcc-addons",
    ]);
  });

  it("kennt evcc-addons bei Docker und Home Assistant nicht", async () => {
    view = await renderStep(TAG, 0, { progress: progress({}, "docker") });
    expect(commandsIn(view.root)).toHaveLength(1);
    view.remove();
    view = await renderStep(TAG, 0, { progress: progress({}, "homeassistant") });
    expect(commandsIn(view.root)).toEqual([]);
    expect(start()?.textContent).toContain("Starte in Home Assistant");
  });
});

describe("Befehl kopieren", () => {
  const command = (copy?: (text: string) => Promise<void>) => {
    vi.stubGlobal("isSecureContext", copy !== undefined);
    if (copy) vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
    return renderView("evcc-import-command", { label: "Starten", command: "sudo x" });
  };

  it("fehlt ohne sicheren Kontext", async () => {
    view = await command();
    expect(view.text("command")).toBe("sudo x");
    expect(view.query("voltgate-button")).toBeNull();
  });

  it("meldet Erfolg und Fehler und beginnt bei einem anderen Befehl neu", async () => {
    const copied: string[] = [];
    view = await command(async (text) => {
      if (copied.length > 0) throw new Error("nicht erlaubt");
      copied.push(text);
    });
    const button = () => view.query<HTMLElement>("voltgate-button")!;
    button().click();
    await view.waitFor(() => button().textContent?.includes("copy.copied"));
    expect(copied).toEqual(["sudo x"]);
    button().click();
    await view.waitFor(() => button().textContent?.includes("copy.failed"));
    Object.assign(view.el, { command: "sudo y" });
    await view.update();
    expect(button().textContent).toContain("copy.button");
  });
});
