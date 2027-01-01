// Schritte 5 und 6: Befehle je Installation, Bestätigung, Sperre und Rückfrage
import type { RenderedView } from "@voltgate/sdk/testing";
import "@voltgate/ui";
import { afterEach, describe, expect, it } from "vitest";
import "../src/views/step-switch.js";
import {
  buttonOf,
  commandsIn,
  LIVE,
  NOW,
  progress,
  renderStep,
  SHADOW,
  writes,
} from "./guide-fixtures.js";

const TAG = "evcc-import-switch";
const SETTINGS = "/api/v1/control/settings";
const STOPPED = { progress: progress({ stopped: NOW }) };
let view: RenderedView<HTMLElement>;
afterEach(() => view.remove());

type Control = HTMLElement & { disabled: boolean; checked: boolean; open: boolean };
const control = (id: string) => view.query<Control>(`[data-testid="${id}"]`)!;
const dialog = () => view.query<Control>("voltgate-dialog")!;
const change = (el: HTMLElement, detail: unknown) =>
  el.dispatchEvent(new CustomEvent("voltgate-change", { detail }));

describe("Schritt 5: evcc sichern und stoppen", () => {
  it("zeigt je Installation die passenden Befehle", async () => {
    view = await renderStep(TAG, 5, {});
    expect(commandsIn(view.root)).toEqual([
      "sudo cp /etc/evcc.yaml ~/evcc.yaml.bak",
      "sudo systemctl disable --now evcc",
      "sudo systemctl disable --now evcc-addons",
    ]);
    view.remove();
    view = await renderStep(TAG, 5, { progress: progress({}, "docker") });
    expect(commandsIn(view.root)).toHaveLength(2);
    expect(view.root.textContent).toContain("docker ps");
    view.remove();
    view = await renderStep(TAG, 5, { progress: progress({}, "homeassistant") });
    expect(commandsIn(view.root)).toEqual([]);
    expect(view.root.textContent).toContain("„Beim Booten starten“ und „Watchdog“ aus");
  });

  it("speichert Installation und Bestätigung", async () => {
    view = await renderStep(TAG, 5, {});
    change(view.query<HTMLElement>("voltgate-mode-switch")!, { value: "docker" });
    await view.update();
    expect(control("confirm-stopped").disabled).toBe(true);
    await view.waitFor(() => !control("confirm-stopped").disabled);
    change(control("confirm-stopped"), { checked: true });
    await view.waitFor(() => writes(view).length === 2);
    expect(writes(view)).toEqual([
      { path: "progress", body: { install: "docker" } },
      { path: "progress", body: { step: "stopped", done: true } },
    ]);
  });

  it("lässt die Bestätigung nach dem Umstellen nachholen, aber nicht zurücknehmen", async () => {
    view = await renderStep(TAG, 5, { shadow: LIVE });
    expect(control("confirm-stopped")).toMatchObject({ checked: false, disabled: false });
    view.remove();
    view = await renderStep(TAG, 5, { shadow: LIVE, ...STOPPED });
    expect(control("confirm-stopped")).toMatchObject({ checked: true, disabled: true });
  });
});

describe("Schritt 6: Schattenbetrieb beenden", () => {
  it("ist ohne Bestätigung gesperrt und führt zu Schritt 5", async () => {
    view = await renderStep(TAG, 6, {});
    expect(control("end-shadow").disabled).toBe(true);
    const selected: number[] = [];
    view.el.addEventListener("step-select", (e) =>
      selected.push((e as CustomEvent<number>).detail),
    );
    buttonOf(view.root, "Zu Schritt 5").click();
    expect(selected).toEqual([5]);
  });

  it("weist auf einen kurzen Vergleich hin, sperrt aber nicht", async () => {
    view = await renderStep(TAG, 6, { ...STOPPED, shadow: { ...SHADOW, days: 2 } });
    expect(view.root.textContent).toContain("Erst 2 von 7 Tagen verglichen");
    expect(control("end-shadow").disabled).toBe(false);
  });

  it("sendet beim Abbrechen nichts", async () => {
    view = await renderStep(TAG, 6, STOPPED);
    control("end-shadow").click();
    await view.update();
    expect(dialog().open).toBe(true);
    control("cancel-live").click();
    await view.update();
    expect(dialog().open).toBe(false);
    expect(writes(view)).toEqual([]);
  });

  it("beendet den Schattenbetrieb auch bei einem Doppelklick genau einmal", async () => {
    view = await renderStep(TAG, 6, STOPPED);
    const events: string[] = [];
    for (const name of ["facts-changed", "step-select"])
      view.el.addEventListener(name, (e) =>
        events.push(`${name} ${(e as CustomEvent<number | null>).detail ?? ""}`.trim()),
      );
    control("end-shadow").click();
    control("confirm-live").click();
    control("confirm-live").click();
    await view.waitFor(() => events.length === 2);
    expect(writes(view)).toEqual([{ path: SETTINGS, body: { dryRun: false } }]);
    expect(events).toEqual(["facts-changed", "step-select 8"]);
  });

  it("bleibt bei einem Fehler offen und zeigt ihn", async () => {
    view = await renderStep(TAG, 6, STOPPED, () => {
      throw new Error("Core nicht erreichbar");
    });
    let moved = 0;
    view.el.addEventListener("step-select", () => moved++);
    control("end-shadow").click();
    control("confirm-live").click();
    const error = await view.waitFor(() => view.query('[role="alert"]'));
    expect(error.textContent).toContain("Core nicht erreichbar");
    expect(moved).toBe(0);
    expect(control("end-shadow").disabled).toBe(false);
  });

  it("sagt nach dem Umstellen nur, seit wann voltgate regelt", async () => {
    view = await renderStep(TAG, 6, { shadow: LIVE, ...STOPPED });
    expect(view.root.textContent).toContain("voltgate regelt seit 20.12.2026, 00:00");
    expect(control("end-shadow")).toBeNull();
  });
});
