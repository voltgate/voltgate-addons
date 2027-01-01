import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EvccDb, EvccDbError } from "../src/evcc-db.js";
import { groupByKey, sessionTargets, suggestMapping } from "../src/mapping.js";
import { sourcesOf } from "../src/sources.js";
// @ts-expect-error -- Generator der Testdatenbank ist ein Node-Skript ohne Typen
import { makeEvccDb } from "./fixtures/make-evcc-db.mjs";

const FIXTURE = resolve(import.meta.dirname, "fixtures/evcc.db");
const NODES = [
  { id: "garage", name: "Garage" },
  { id: "heizstab", name: "Heizstab Bad" },
];
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "evcc-db-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Kopie der Testdatenbank, verändert mit `sql` */
async function variant(sql: string): Promise<string> {
  const file = join(dir, "evcc.db");
  (makeEvccDb as (file: string) => void)(file);
  const db = new DatabaseSync(file);
  db.exec(sql);
  db.close();
  return file;
}

function reasonOf(file: string) {
  try {
    EvccDb.open(file).close();
  } catch (err) {
    if (err instanceof EvccDbError) return err.reason;
    throw err;
  }
  throw new Error("expected EvccDbError");
}

describe("EvccDb", () => {
  it("liest Entities und Ladepunkte der Testdatenbank, ohne sie zu ändern", async () => {
    const before = await readFile(FIXTURE);
    const db = EvccDb.open(FIXTURE);
    const sources = sourcesOf(db.entities(), db.loadpoints());
    db.close();
    expect(sources.map((s) => [s.source, s.kind, s.title, s.slots, s.sessions])).toEqual([
      ["entity:1", "home", "home", 16, 0],
      ["entity:2", "grid", "grid", 16, 0],
      ["entity:3", "pv", "Dach Süd", 16, 0],
      ["entity:4", "pv", "Garage Dach", 16, 0],
      ["entity:5", "battery", "Speicher", 16, 0],
      ["loadpoint:Garage", "consumer", "Garage", 16, 2],
      ["loadpoint:Carport", "consumer", "Carport", 0, 1],
      ["entity:7", "consumer", "Heizstab", 16, 0],
    ]);
    expect(await readFile(FIXTURE)).toEqual(before);
  });

  it("lässt nur den letzten Ladevorgang ohne Ende aus", async () => {
    const db = EvccDb.open(FIXTURE);
    expect(db.sessions(["Garage", "Carport"], 0, 10).map((s) => s.id)).toEqual([1, 2, 3]);
    expect(db.sessionTotals(["Garage"])).toEqual({ count: 2, energy: 17 });
    expect([db.runningSessions(["Garage"]), db.runningSessions(["Carport"])]).toEqual([1, 0]);
    db.close();
    const ended = EvccDb.open(
      await variant("UPDATE sessions SET finished = '2026-03-02 21:00:00+01:00' WHERE id = 4"),
    );
    expect(ended.sessionTotals(["Garage"])).toEqual({ count: 3, energy: 20 });
    expect(ended.runningSessions(["Garage"])).toBe(0);
    ended.close();
  });

  it("schlägt Ziele nach Titel vor und fasst PV-Anlagen zusammen", () => {
    const db = EvccDb.open(FIXTURE);
    const sources = sourcesOf(db.entities(), db.loadpoints());
    db.close();
    const mapping = suggestMapping(sources, NODES);
    expect(mapping).toMatchObject({
      "entity:2": "grid",
      "loadpoint:Garage": "garage",
      "loadpoint:Carport": null,
      "entity:7": "heizstab",
    });
    const groups = groupByKey(sources, mapping);
    expect(groups.find((g) => g.key === "pv.power")?.meters).toEqual([3, 4]);
    expect(groups.map((g) => g.key)).toContain("consumer:garage.power");
    expect([...sessionTargets(sources, mapping)]).toEqual([["Garage", "garage"]]);
  });

  it("lehnt Dateien ab, die keine SQLite-Datenbank sind", async () => {
    const file = join(dir, "evcc.db");
    await writeFile(file, "kein sqlite ".repeat(100));
    expect(reasonOf(file)).toEqual({ key: "evcc-import.error.notSqlite" });
  });

  it("erkennt eine verschlüsselte Sicherung an ihrer Kennung", async () => {
    const file = join(dir, "evcc.db");
    await writeFile(file, "age-encryption.org/v1\n-> scrypt abc 18\n" + "x".repeat(200));
    expect(reasonOf(file)).toEqual({ key: "evcc-import.error.encrypted" });
  });

  it("meldet eine fehlende Datei wie eine ungültige", () => {
    expect(reasonOf(join(dir, "fehlt.db"))).toEqual({ key: "evcc-import.error.notSqlite" });
  });

  it("erkennt das alte Schema der Meter-Tabelle", async () => {
    const file = await variant(
      "DROP TABLE meters; CREATE TABLE meters (meter integer, ts datetime, val real);",
    );
    expect(reasonOf(file)).toEqual({ key: "evcc-import.error.oldSchema" });
  });

  it("nennt fehlende Tabellen und Spalten eines unbekannten Schemas", async () => {
    const file = await variant(
      "ALTER TABLE sessions DROP COLUMN charged_kwh; DROP TABLE meters_daily;",
    );
    expect(reasonOf(file)).toEqual({
      key: "evcc-import.error.schema",
      params: {
        missing: expect.stringMatching(
          /sessions\.charged_kwh.*meters_daily|meters_daily.*sessions\.charged_kwh/,
        ),
      },
    });
  });
});
