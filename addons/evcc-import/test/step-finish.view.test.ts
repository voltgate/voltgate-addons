// Schritte 7 bis 9: Port, Beobachten, evcc entfernen
import type { RenderedView } from "@voltgate/sdk/testing";
import "@voltgate/ui";
import { afterEach, describe, expect, it } from "vitest";
import "../src/views/step-finish.js";
import {
  buttonOf,
  commandsIn,
  DAY,
  LIVE,
  NOW,
  progress,
  renderStep,
  writes,
} from "./guide-fixtures.js";

const TAG = "evcc-import-finish";
let view: RenderedView<HTMLElement>;
afterEach(() => view.remove());

describe("Schritte 7 bis 9", () => {
  it("sind im Schattenbetrieb zu lesen, aber gesperrt", async () => {
    for (const [step, text] of [
      [7, "Überspringen"],
      [8, "Alles in Ordnung"],
      [9, "evcc ist entfernt"],
    ] as const) {
      view = await renderStep(TAG, step, {});
      expect(view.root.textContent).toContain("sobald voltgate regelt");
      expect(buttonOf(view.root, text).disabled).toBe(true);
      view.remove();
    }
  });

  it("Schritt 7 zeigt die Zeile für Port 80; Erledigt und Überspringen setzen beide port", async () => {
    for (const text of ["Erledigt", "Überspringen"]) {
      view = await renderStep(TAG, 7, { shadow: LIVE });
      expect(commandsIn(view.root)).toEqual(['"port": 80', "sudo systemctl restart voltgate"]);
      buttonOf(view.root, text).click();
      await view.waitFor(() => writes(view).length > 0);
      expect(writes(view)).toEqual([{ path: "progress", body: { step: "port", done: true } }]);
      view.remove();
    }
  });

  it("Schritt 8 zählt die Stunden herunter", async () => {
    view = await renderStep(TAG, 8, { shadow: LIVE });
    expect(view.text("remaining")).toBe("Noch etwa 12 h");
    buttonOf(view.root, "Alles in Ordnung").click();
    await view.waitFor(() => writes(view).length > 0);
    expect(writes(view)).toEqual([{ path: "progress", body: { step: "observed", done: true } }]);
    view.remove();
    view = await renderStep(TAG, 8, { shadow: { ...LIVE, endedAt: NOW - 2 * DAY } });
    expect(view.text("remaining")).toBe("Die 24 Stunden sind um.");
    view.remove();
    view = await renderStep(TAG, 8, { shadow: { ...LIVE, endedAt: NOW + 5 } });
    expect(view.text("remaining")).toBe("Noch etwa 24 h");
  });

  it("Schritt 8 empfiehlt Benachrichtigungen nur, wenn sie fehlen", async () => {
    view = await renderStep(TAG, 8, { shadow: LIVE });
    expect(buttonOf(view.root, "Benachrichtigungen")).toBeUndefined();
    view.remove();
    view = await renderStep(TAG, 8, { shadow: LIVE, notify: false });
    buttonOf(view.root, "Benachrichtigungen einrichten").click();
    expect(view.ctx.navigated).toEqual(["/addons/marketplace"]);
  });

  it("Schritt 9 nennt das Datum und den Befehl und schließt den Umstieg ab", async () => {
    const shadow = { ...LIVE, endedAt: NOW };
    view = await renderStep(TAG, 9, { shadow });
    expect(view.text("remove-text")).toContain("bis zum 17.01.2027");
    expect(commandsIn(view.root)).toEqual(["sudo apt remove evcc"]);
    buttonOf(view.root, "evcc ist entfernt").click();
    await view.waitFor(() => writes(view).length > 0);
    expect(writes(view)).toEqual([{ path: "progress", body: { step: "removed", done: true } }]);
    view.remove();
    view = await renderStep(TAG, 9, {
      ...{ shadow, progress: progress({ removed: NOW }, "homeassistant") },
    });
    expect(view.text("complete")).toContain("Der Umstieg ist abgeschlossen.");
    expect(view.root.textContent).toContain("Deinstallieren");
  });
});
