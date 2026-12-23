// Das Addon als Ganzes über den Worker-Harness: Upload der Testdatenbank, Zuordnung, Vorschau,
// Import in history.import, zweiter Import ohne Dubletten, abgelehnte Dateien
import { createWorkerHarness, waitFor, type WorkerHarness } from "@voltgate/sdk/testing";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { suggestMapping } from "../src/mapping.js";
import type { ImportState, Preview } from "../src/types.js";

const ADDON = resolve(import.meta.dirname, "..");
const FIXTURE = join(ADDON, "test/fixtures/evcc.db");
const NODES = [
  { id: "garage", name: "Garage" },
  { id: "heizstab", name: "Heizstab" },
];
/** 2026-03-01 10:00 Europe/Berlin */
const MARCH1_10 = Date.parse("2026-03-01T09:00:00Z");
let harness: WorkerHarness | undefined;

afterEach(async () => {
  await harness?.stop();
  harness = undefined;
});

async function state(h: WorkerHarness): Promise<ImportState> {
  return (await h.request("GET", "/state")).body as ImportState;
}

const until = (h: WorkerHarness, ok: (s: ImportState) => boolean) =>
  waitFor(async () => {
    const current = await state(h);
    return ok(current) && current;
  });

async function uploaded(): Promise<{ h: WorkerHarness; ready: ImportState }> {
  const h = await createWorkerHarness(ADDON);
  harness = h;
  await h.upload(FIXTURE, "evcc.db");
  return { h, ready: await until(h, (s) => s.phase === "ready") };
}

describe("evcc-import im Worker-Harness", () => {
  it("zeigt eine Vorschau und importiert Viertelstunden, Tage und Sitzungen", async () => {
    const { h, ready } = await uploaded();
    const mapping = suggestMapping(ready.sources, NODES);
    const preview = (await h.request("POST", "/preview", { mapping })).body as Preview;
    expect(preview.rows.find((row) => row.key === "pv.power")).toEqual({
      ...{ key: "pv.power", slots: 16, days: 2, importKwh: 12, exportKwh: 0 },
    });
    expect(preview.sessions).toEqual({ count: 2, energyKwh: 17 });
    expect(preview.from).toBe(MARCH1_10);

    const started = await h.request("POST", "/import", { mapping });
    expect(started.status).toBe(202);
    const done = await until(h, (s) => s.phase === "done");
    expect(done.report).toMatchObject({
      quarters: { written: 96, skipped: 0 },
      days: { written: 12, skipped: 0 },
      sessions: { written: 2, skipped: 0, incomplete: 0 },
    });
    expect(done.progress).toEqual({ done: 110, total: 110 });
    expect(h.problems).toEqual([]);
  });

  it("schreibt Werte in voltgate-Richtung, Tage in der Zeitzone und Sitzungen ohne Ende", async () => {
    const { h, ready } = await uploaded();
    await h.request("POST", "/import", { mapping: suggestMapping(ready.sources, NODES) });
    await until(h, (s) => s.phase === "done");
    const { quarters, days, sessions } = h.imported;
    expect(quarters.get(`grid.power@${MARCH1_10}`)?.energy).toBe(-250);
    expect(quarters.get(`battery.power@${MARCH1_10}`)?.energy).toBe(100);
    expect(quarters.get(`consumer:garage.power@${MARCH1_10}`)?.energy).toBe(750);
    expect(days.get("grid.power@2026-03-01")).toEqual({
      ...{ key: "grid.power", day: "2026-03-01", importWh: 400, exportWh: 2400, cost: 0.12 },
    });
    expect(days.get("battery.power@2026-03-02")).toMatchObject({ importWh: 1600, exportWh: 800 });
    expect(sessions.get("2")).toMatchObject({
      consumer: "garage",
      end: Date.parse("2026-03-02T08:30:00Z") + 7_200_000,
      energy: 11_000,
      cost: null,
    });
    expect([...sessions.keys()]).toEqual(["1", "2"]);
  });

  it("überspringt beim zweiten Import vorhandene Zeilen und wartet im Long-Poll", async () => {
    const { h, ready } = await uploaded();
    const mapping = suggestMapping(ready.sources, NODES);
    await h.request("POST", "/import", { mapping });
    const first = await until(h, (s) => s.phase === "done");
    const polled = await h.request("GET", `/state?after=${first.version - 1}`);
    expect((polled.body as ImportState).version).toBe(first.version);
    await h.request("POST", "/import", { mapping });
    const second = await until(h, (s) => s.phase === "done" && s.version > first.version);
    expect(second.report).toMatchObject({
      quarters: { written: 0, skipped: 96 },
      days: { written: 0, skipped: 12 },
      sessions: { written: 0, skipped: 2 },
    });
    expect(h.kv.get("report")).toEqual(second.report);
  });

  it("lehnt eine Datei ohne SQLite ab und importiert dann nichts", async () => {
    const h = await createWorkerHarness(ADDON);
    harness = h;
    const file = join(h.dataDir, "kaputt.db");
    await writeFile(file, "kein sqlite ".repeat(100));
    await h.upload(file, "evcc.db");
    const failed = await until(h, (s) => s.phase === "error");
    expect(failed.error).toEqual({ key: "evcc-import.error.notSqlite" });
    const response = await h.request("POST", "/import", { mapping: {} });
    expect(response).toMatchObject({ status: 409, body: { code: "no-file" } });
    expect((await h.request("POST", "/preview", { mapping: "x" })).status).toBe(422);
  });
});

describe("evcc-import: Debug-Log", () => {
  const linesOf = (h: WorkerHarness, msg: string) =>
    h.logs.filter((line) => line.includes(`msg="${msg}"`));

  it("loggt die geprüfte Datei und jeden Block, nie den Dateinamen", async () => {
    const h = await createWorkerHarness(ADDON, { logLevel: "debug" });
    harness = h;
    await h.upload(FIXTURE, "familie-muster-evcc.db");
    const ready = await until(h, (s) => s.phase === "ready");
    await h.request("POST", "/import", { mapping: suggestMapping(ready.sources, NODES) });
    await until(h, (s) => s.phase === "done");
    expect(linesOf(h, "evcc file checked")).toHaveLength(1);
    expect(linesOf(h, "evcc file checked")[0]).toMatch(/ sources=\d+ size=\d+/);
    const batches = linesOf(h, "evcc import batch");
    expect(batches.some((line) => / kind=quarters rows=\d+ quarters=\d+ days=0 /.test(line))).toBe(
      true,
    );
    expect(batches.some((line) => line.includes(" kind=days "))).toBe(true);
    expect(batches.some((line) => / kind=sessions rows=2 .* sessions=2 skipped=0/.test(line))).toBe(
      true,
    );
    expect(h.logs.join("\n")).not.toContain("familie-muster");
  });

  it("loggt eine abgelehnte Datei mit Grund", async () => {
    const h = await createWorkerHarness(ADDON);
    harness = h;
    const file = join(h.dataDir, "kaputt.db");
    await writeFile(file, "kein sqlite ".repeat(100));
    await h.upload(file, "evcc.db");
    await until(h, (s) => s.phase === "error");
    expect(linesOf(h, "evcc file rejected")).toHaveLength(1);
    expect(linesOf(h, "evcc file rejected")[0]).toContain("reason=evcc-import.error.notSqlite");
  });
});
