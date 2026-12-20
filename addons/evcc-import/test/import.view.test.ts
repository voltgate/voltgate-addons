import { loadViewMessages, renderView, type RenderedView } from "@voltgate/sdk/testing";
import type { ViewApiInit } from "@voltgate/sdk/view";
import "@voltgate/ui";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ImportState, Preview, Report, SourceItem } from "../src/types.js";
import "../src/views/import.js";
import { MIGRATION_GUIDE_URL, type ImportPage } from "../src/views/import.js";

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
  ...patch,
});

const CONSUMERS = {
  dryRun: true,
  consumers: [
    { id: "garage", name: "Garage" },
    { id: "heizstab", name: "Heizstab" },
  ],
};

let view: RenderedView<ImportPage> | undefined;
afterEach(() => view?.remove());

async function mount(api: (path: string, init?: ViewApiInit) => unknown) {
  view = await renderView<ImportPage>(
    "evcc-import-page",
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

const inner = (v: RenderedView<ImportPage>, tag: string) => v.query(tag)?.shadowRoot ?? undefined;

describe("Seite evcc-Import", () => {
  it("verlinkt die Checkliste für den Umstieg in einem neuen Tab", async () => {
    const v = await mount(() => state({}));
    const link = v.query<HTMLAnchorElement>('[data-testid="guide"] a')!;
    expect(link.textContent?.trim()).toBe("Checkliste für den Umstieg");
    expect(link.getAttribute("href")).toBe(MIGRATION_GUIDE_URL);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("erklärt das Kopieren und schlägt die Zuordnung nach Namen vor", async () => {
    const v = await mount(() => state({}));
    expect(v.root.textContent).toContain("scp pi:/var/lib/evcc/evcc.db .");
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
      if (path === "state?after=2") return state({ version: 3, phase: "done", report: REPORT });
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
      if (path === "state") return state({ version: 0, phase: "empty", file: null, sources: [] });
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
});
