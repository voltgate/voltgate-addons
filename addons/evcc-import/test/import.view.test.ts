// Rahmen des Leitfadens: Auswahl, Liste, Kopf, Warnung, Rückweg, Rechte und Laden
import { renderView, type RenderedView, type RenderOptions } from "@voltgate/sdk/testing";
import "@voltgate/ui";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Report, SourceItem } from "../src/types.js";
import "../src/views/import.js";
import type { ImportPage } from "../src/views/import.js";
import { MIGRATION_GUIDE_URL } from "../src/views/step-list.js";
import {
  buttonOf,
  DAY,
  EMPTY_IMPORT,
  FakeCore,
  LIVE,
  messages,
  NOW,
  SHADOW,
  writes,
} from "./guide-fixtures.js";

let core: FakeCore;
let view: RenderedView<ImportPage>;
beforeEach(() => (core = new FakeCore()));
afterEach(() => view.remove());

async function mount(options: RenderOptions = {}) {
  view = await renderView<ImportPage>(
    "evcc-import-page",
    {},
    { addon: "evcc-import", messages, api: core.respond, ...options },
  );
  return view;
}

const title = () => view.text("step-title");
const list = () => view.query("evcc-import-steps")!.shadowRoot!;
const stepButton = (n: number) => list().querySelector<HTMLElement>(`[data-testid="step-${n}"]`)!;
const click = async (id: string) => {
  view.query<HTMLElement>(`[data-testid="${id}"]`)!.click();
  await view.update();
};
const inner = (tag: string) => view.query(tag)!.shadowRoot!;

async function opened(options?: RenderOptions) {
  await mount(options);
  await view.waitFor(() => title());
}

describe("Leitfaden: Schritte", () => {
  it("öffnet den ersten offenen Pflichtschritt", async () => {
    await opened();
    expect(title()).toBe("evcc sichern und stoppen");
    expect(view.text("position")).toBe("Schritt 5 von 9");
    expect(stepButton(5).getAttribute("aria-current")).toBe("step");
    expect(stepButton(1).textContent).toContain("erledigt");
    expect(stepButton(6).textContent).toContain("gesperrt");
    expect(stepButton(4).textContent).toContain("freiwillig");
  });

  it("wechselt den Schritt über Liste, Weiter und Zurück und fokussiert die Überschrift", async () => {
    await opened();
    stepButton(1).click();
    await view.update();
    expect(title()).toBe("voltgate einrichten");
    await view.update();
    expect(view.el.shadowRoot!.activeElement?.textContent?.trim()).toBe("voltgate einrichten");
    await click("next");
    expect(title()).toBe("Tibber Pulse umstellen");
    await click("previous");
    await click("previous");
    expect(title()).toBe("voltgate einrichten");
    for (let n = 1; n < 9; n++) await click("next");
    expect(title()).toBe("evcc entfernen");
    expect(view.query<HTMLElement & { disabled: boolean }>('[data-testid="next"]')?.disabled).toBe(
      true,
    );
  });

  it("öffnet auf dem Handy die Liste und schließt sie mit der Auswahl", async () => {
    await opened();
    const guide = () => view.query(".guide")!;
    expect(guide().hasAttribute("data-list")).toBe(false);
    await click("toggle-list");
    expect(guide().hasAttribute("data-list")).toBe(true);
    stepButton(3).click();
    await view.update();
    expect(guide().hasAttribute("data-list")).toBe(false);
  });

  it("verlinkt die ausführliche Anleitung in einem neuen Tab", async () => {
    await opened();
    const link = list().querySelector<HTMLAnchorElement>('[data-testid="guide"]')!;
    expect(link.textContent?.trim()).toBe("Ausführliche Anleitung");
    expect(link.getAttribute("href")).toBe(MIGRATION_GUIDE_URL);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });
});

describe("Leitfaden: Import bleibt eingehängt", () => {
  const MARCH1 = Date.parse("2026-03-01T09:00:00Z");
  const source: SourceItem = {
    ...{ source: "entity:2", kind: "grid", group: "grid", title: "grid", entities: [2] },
    ...{ slots: 16, sessions: 0, first: MARCH1, last: MARCH1 + DAY },
  };
  const report: Report = {
    ...{ quarters: { written: 1, skipped: 0 }, days: { written: 1, skipped: 0 } },
    ...{ sessions: { written: 0, skipped: 0, incomplete: 0 }, finishedAt: NOW },
  };

  it("behält die Zuordnung beim Wechsel und hakt Schritt 4 am Ende ab", async () => {
    const ready = { ...EMPTY_IMPORT, version: 1, phase: "ready" as const, sources: [source] };
    const done = { ...EMPTY_IMPORT, version: 3, phase: "done" as const, report, importedAt: NOW };
    let finish = () => {};
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const importing = { ...ready, version: 2, phase: "importing" as const };
    core.importState = ready;
    await opened({
      api: (path, init) => {
        if (path === "import") return { ...importing, progress: { done: 0, total: 2 } };
        if (path === "state?after=2") return finished.then(() => done);
        return core.respond(path, init);
      },
    });
    stepButton(4).click();
    await view.update();
    const history = view.query<HTMLElement>("evcc-import-history")!;
    expect(history.hidden).toBe(false);
    const mapping = await view.waitFor(() =>
      inner("evcc-import-history").querySelector("evcc-import-mapping"),
    );
    const select = await view.waitFor(() => mapping.shadowRoot?.querySelector("select"));
    select.value = "";
    select.dispatchEvent(new Event("change"));
    await click("previous");
    expect(history.hidden).toBe(true);
    await click("next");
    expect(view.query("evcc-import-history")).toBe(history);
    buttonOf(inner("evcc-import-history"), "Importieren").click();
    const sent = await view.waitFor(() => view.ctx.calls.find((c) => c.path === "import"));
    expect(sent.init?.body).toEqual({ mapping: { "entity:2": null } });
    await click("next");
    expect(stepButton(4).dataset.state).toBe("open");
    finish();
    await view.waitFor(() => stepButton(4).dataset.state === "done");
    expect(stepButton(4).textContent).toContain("Übernommen am 20.12.2026");
  });
});

describe("Leitfaden: Stand aus dem Core", () => {
  const controller = () => view.text("controller");

  it("sagt im Kopf, wer regelt", async () => {
    await opened();
    expect(controller()).toBe("evcc regelt, voltgate beobachtet");
    view.remove();
    core.progress.confirmed = { stopped: NOW };
    await opened();
    expect(controller()).toBe("Gerade regelt niemand");
  });

  it("warnt, wenn voltgate ohne Bestätigung regelt, und führt zu Schritt 5", async () => {
    core.shadow = LIVE;
    await opened();
    expect(controller()).toBe("voltgate regelt");
    stepButton(8).click();
    await view.update();
    buttonOf(view.query('[data-testid="stop-warning"]')!, "Zu Schritt 5").click();
    await view.update();
    expect(title()).toBe("evcc sichern und stoppen");
  });

  it("setzt Bestätigungen aus einem früheren Versuch zurück", async () => {
    core.progress.confirmed = { stopped: SHADOW.since - 1, observed: SHADOW.since - 1 };
    await opened();
    expect(writes(view)).toEqual([
      { path: "progress/reset", body: { steps: ["stopped", "observed"] } },
    ]);
    expect(stepButton(5).dataset.state).toBe("open");
    expect(controller()).toBe("evcc regelt, voltgate beobachtet");
  });

  it("lädt neu, wenn der Schattenbetrieb woanders wechselt", async () => {
    await opened();
    view.ctx.publish("control", { dryRun: true });
    const before = view.ctx.calls.length;
    view.ctx.publish("control", { dryRun: true });
    expect(view.ctx.calls.length).toBe(before);
    core.shadow = LIVE;
    view.ctx.publish("control", { dryRun: false });
    await view.waitFor(() => controller() === "voltgate regelt");
  });

  it("behält aus der Konfiguration eines Pulse nur die Art der Verbindung", async () => {
    core.devices = [
      { id: 7, type: "tibber-pulse", name: "Pulse" },
      { id: 8, type: "tibber-pulse", name: "Alt" },
      { id: 9, type: "shelly", name: "Shelly" },
    ];
    core.configs = { 7: { connection: "cloud", token: "geheim-123" } };
    core.assets.push({ id: "pulse", device: 7, function: "grid", name: "Pulse" });
    await opened();
    expect(title()).toBe("Tibber Pulse umstellen");
    expect(view.el.core?.pulses).toEqual([
      { name: "Pulse", asset: "pulse", connection: "cloud" },
      { name: "Alt", asset: null, connection: null },
    ]);
    expect(JSON.stringify(view.el.core)).not.toContain("geheim");
    expect(view.ctx.calls.map((c) => c.path)).not.toContain("/api/v1/devices/9/config");
  });

  it("zeigt einen Fehler beim Laden mit „Erneut laden“", async () => {
    core.failing.add("/api/v1/control/shadow");
    await mount();
    const error = await view.waitFor(() => view.query('[data-testid="load-error"]'));
    expect(title()).toBeUndefined();
    core.failing.clear();
    buttonOf(error, "Erneut laden").click();
    await view.waitFor(() => title());
    expect(view.query('[data-testid="load-error"]')).toBeNull();
  });
});

describe("Leitfaden: Rechte und Rückweg", () => {
  it("fragt ohne Admin-Rechte nichts ab und lädt nach der Anmeldung", async () => {
    const session = { authenticated: false, scope: "read" as const, user: null };
    await mount({ session });
    expect(view.text("no-admin")).toContain("Admin");
    expect(view.query("evcc-import-steps")).toBeNull();
    expect(view.ctx.calls).toEqual([]);
    Object.assign(view.ctx.session(), { scope: "admin" });
    view.ctx.setEnv({});
    await view.waitFor(() => title());
    expect(view.query('[data-testid="no-admin"]')).toBeNull();
  });

  it("öffnet den Rückweg und kehrt zum ersten offenen Schritt zurück", async () => {
    core.shadow = LIVE;
    core.progress.confirmed = { stopped: NOW - DAY };
    await opened();
    expect(title()).toBe("24 Stunden beobachten");
    list().querySelector<HTMLElement>('[data-testid="way-back"]')!.click();
    await view.update();
    expect(title()).toBe("Zurück zu evcc");
    expect(list().querySelector("[aria-current]")).toBeNull();
    buttonOf(inner("evcc-import-back"), "Schattenbetrieb einschalten").click();
    await view.waitFor(() => inner("evcc-import-back").querySelector('[data-testid="start-evcc"]'));
    await click("leave-back");
    expect(title()).toBe("Entscheidungen vergleichen");
  });

  it("zeigt nach dem Umstellen Schritt 8", async () => {
    core.progress.confirmed = { stopped: NOW };
    await opened();
    expect(title()).toBe("Schattenbetrieb beenden");
    const step = inner("evcc-import-switch");
    step.querySelector<HTMLElement>('[data-testid="end-shadow"]')!.click();
    step.querySelector<HTMLElement>('[data-testid="confirm-live"]')!.click();
    await view.waitFor(() => title() === "24 Stunden beobachten");
    await view.waitFor(() => view.text("controller") === "voltgate regelt");
  });
});
