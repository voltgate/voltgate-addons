import { loadViewMessages, renderView, type RenderedView } from "@voltgate/sdk/testing";
import type { ViewApiInit } from "@voltgate/sdk/view";
import "@voltgate/ui";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ImportState, Preview, Report, SourceItem } from "../src/types.js";
import type { ImportHistory } from "../src/views/import-step.js";
import "../src/views/import-step.js";
import { commandsIn } from "./guide-fixtures.js";

/** Ordner des Addons, unabhängig vom Arbeitsverzeichnis von Vitest */
const ADDON = resolve(import.meta.dirname, "..");
const messages = loadViewMessages(ADDON, "evcc-import");
const MARCH1 = Date.parse("2026-03-01T09:00:00Z");

const source = (patch: Partial<SourceItem>): SourceItem => ({
  ...{ source: "entity:2", kind: "grid", group: "grid", title: "grid", entities: [2] },
  ...{ slots: 16, sessions: 0, first: MARCH1, last: MARCH1 + 86_400_000 },
  ...patch,
});

const SOURCES = [
  source({}),
  source({ source: "loadpoint:Garage", kind: "consumer", group: "loadpoint", title: "Garage" }),
  source({ source: "entity:7", kind: "consumer", group: "consumer", title: "Heizstab" }),
];

const REPORT: Report = {
  quarters: { written: 48, skipped: 0 },
  days: { written: 6, skipped: 0 },
  sessions: { written: 2, skipped: 0, incomplete: 0 },
  finishedAt: MARCH1,
};

const PREVIEW: Preview = {
  from: MARCH1,
  to: MARCH1 + 86_400_000,
  rows: [{ key: "consumer:garage.power", slots: 16, days: 2, importKwh: 12, exportKwh: 0 }],
  sessions: { count: 2, energyKwh: 17 },
};

const state = (patch: Partial<ImportState>): ImportState => ({
  ...{ version: 1, phase: "ready", file: { name: "evcc.db", size: 3 * 1024 * 1024 } },
  ...{ sources: SOURCES, error: null, progress: null, report: null },
  ...{ importedAt: null, ...patch },
});
const EMPTY = state({ version: 0, phase: "empty", file: null, sources: [] });
const DONE = state({ phase: "done", file: null, sources: [], report: REPORT, importedAt: MARCH1 });

const CONSUMERS = {
  dryRun: true,
  consumers: [
    { id: "garage", name: "Garage" },
    { id: "heizstab", name: "Heizstab" },
  ],
};

let view: RenderedView<ImportHistory> | undefined;
afterEach(() => view?.remove());

async function mount(api: (path: string, init?: ViewApiInit) => unknown) {
  view = await renderView<ImportHistory>(
    "evcc-import-history",
    {},
    {
      addon: "evcc-import",
      api,
      messages,
      live: { consumers: CONSUMERS },
    },
  );
  return view;
}

const inner = (v: RenderedView<ImportHistory>, tag: string) =>
  v.query(tag)?.shadowRoot ?? undefined;

const button = (v: RenderedView<ImportHistory>, text: string) =>
  [...v.root.querySelectorAll<HTMLElement>("voltgate-button")].find((b) =>
    b.textContent?.includes(text),
  )!;

describe("Ablauf des Imports", () => {
  it("erklärt die Sicherung aus evcc, den Weg per Terminal nur aufklappbar", async () => {
    const v = await mount(() => EMPTY);
    expect(v.text("backup-guide")).toContain("Sichern & Wiederherstellen");
    expect(v.root.textContent).toContain("löscht die Datei nach dem Import");
    const terminal = v.query<HTMLDetailsElement>('[data-testid="terminal"]')!;
    expect(terminal.open).toBe(false);
    expect(commandsIn(terminal)).toEqual(["scp pi:/var/lib/evcc/evcc.db ."]);
    expect(terminal.textContent).toContain("Stoppe evcc zuerst");
  });

  it("schlägt die Zuordnung nach Namen vor", async () => {
    const v = await mount(() => state({}));
    expect(v.query('[data-testid="backup-guide"]')).toBeNull();
    expect(v.text("uploaded-file")).toBe("Datei: evcc.db (3 MB)");
    const mapping = await v.waitFor(() => inner(v, "evcc-import-mapping"));
    const selects = [...mapping.querySelectorAll("select")].map((select) => select.value);
    expect(selects).toEqual(["grid", "garage", "heizstab"]);
  });

  it("schickt die geänderte Zuordnung an Vorschau und Import und zeigt den Bericht", async () => {
    const v = await mount((path) => {
      if (path === "preview") return PREVIEW;
      if (path === "import")
        return state({ version: 2, phase: "importing", progress: { done: 0, total: 5 } });
      if (path === "state?after=2") return { ...DONE, version: 3 };
      return state({});
    });
    const mapping = await v.waitFor(() => inner(v, "evcc-import-mapping"));
    const heater = mapping.querySelectorAll("select")[2];
    heater.value = "";
    heater.dispatchEvent(new Event("change"));
    const buttons = () => [...v.root.querySelectorAll("voltgate-button")] as HTMLElement[];
    await v.update();
    buttons()
      .find((b) => b.textContent?.includes("Vorschau"))!
      .click();
    const preview = await v.waitFor(() => inner(v, "evcc-import-preview"));
    expect(preview.querySelector('[data-testid="preview-sessions"]')?.textContent).toContain(
      "2 Ladevorgänge mit 17 kWh",
    );
    expect(preview.querySelector("td")?.textContent).toBe("Garage");
    const expected = {
      mapping: { "entity:2": "grid", "loadpoint:Garage": "garage", "entity:7": null },
    };
    expect(v.ctx.calls.find((c) => c.path === "preview")?.init?.body).toEqual(expected);
    buttons()
      .find((b) => b.textContent?.includes("Importieren"))!
      .click();
    const report = await v.waitFor(() => inner(v, "evcc-import-report"));
    expect(report.textContent).toContain("Viertelstunden: 48 übernommen, 0 schon vorhanden");
    expect(v.ctx.calls.find((c) => c.path === "import")?.init?.body).toEqual(expected);
  });

  it("lädt die gewählte Datei hoch und wartet auf die Prüfung im Worker", async () => {
    const v = await mount((path) => {
      if (path === "state") return EMPTY;
      if (path.startsWith("/api/v1/addons/")) return { name: "evcc.db", size: 10 };
      return state({ version: 1 });
    });
    const input = v.query<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["sqlite"], "meine.db");
    Object.defineProperty(input, "files", { value: [file] });
    input.dispatchEvent(new Event("change"));
    await v.waitFor(() => inner(v, "evcc-import-mapping"));
    const upload = v.ctx.calls.find((c) => c.path.startsWith("/api/v1/addons/"));
    expect(upload).toEqual({
      path: "/api/v1/addons/evcc-import/uploads?name=evcc.db",
      init: { method: "POST", upload: file },
    });
    expect(v.ctx.calls.map((c) => c.path)).toContain("state?after=0");
  });

  it("zeigt abgelehnte Dateien mit verständlicher Meldung", async () => {
    const error = { key: "evcc-import.error.schema", params: { missing: "sessions.charged_kwh" } };
    const v = await mount(() => state({ phase: "error", sources: [], error }));
    expect(v.text("import-error")).toBe(
      "Unbekanntes Schema der evcc.db, es fehlt: sessions.charged_kwh. Unterstützt wird das Format von evcc 0.321.",
    );
    expect(v.query("evcc-import-mapping")).toBeNull();
  });

  it("sagt bei einer verschlüsselten Sicherung, was zu tun ist", async () => {
    const error = { key: "evcc-import.error.encrypted" };
    const v = await mount(() => state({ phase: "error", sources: [], error }));
    expect(v.text("import-error")).toContain("ohne Verschlüsselung herunter");
    expect(v.query('[data-testid="backup-guide"]')).not.toBeNull();
    expect(v.query<HTMLInputElement>('input[type="file"]')?.accept).toContain(".age");
  });

  it("nennt im Bericht einen noch laufenden Ladevorgang, sonst nichts dazu", async () => {
    const sessions = { ...REPORT.sessions, running: 1 };
    const v = await mount(() => ({ ...DONE, report: { ...REPORT, sessions } }));
    const report = await v.waitFor(() => inner(v, "evcc-import-report"));
    expect(report.textContent).toContain("Noch nicht beendet: 1.");
    v.remove();
    const old = await mount(() => DONE);
    const before = await old.waitFor(() => inner(old, "evcc-import-report"));
    expect(before.textContent).not.toContain("Noch nicht beendet");
  });

  it("öffnet nach dem Import mit „Erneut übernehmen“ wieder den Upload", async () => {
    const v = await mount(() => DONE);
    await v.waitFor(() => inner(v, "evcc-import-report"));
    expect(v.query('input[type="file"]')).toBeNull();
    button(v, "Erneut übernehmen").click();
    await v.update();
    expect(v.query('[data-testid="backup-guide"]')).not.toBeNull();
    expect(v.query("evcc-import-report")).toBeNull();
  });

  it("verwirft die Datei mit „Andere Datei“ und meldet jeden Zustand", async () => {
    const v = await mount((path) => (path === "file" ? { ...EMPTY, version: 2 } : state({})));
    await v.waitFor(() => inner(v, "evcc-import-mapping"));
    const states: ImportState[] = [];
    v.el.addEventListener("history-state", (event) =>
      states.push((event as CustomEvent<ImportState>).detail),
    );
    button(v, "Andere Datei").click();
    await v.waitFor(() => v.query('[data-testid="backup-guide"]'));
    expect(v.ctx.calls.at(-1)).toEqual({ path: "file", init: { method: "DELETE" } });
    expect(states.map((s) => s.phase)).toEqual(["empty"]);
  });
});
