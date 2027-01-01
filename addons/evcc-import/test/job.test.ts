// `ImportJob` ohne Harness: `restore()` mit vorbelegtem KV (Bestand bis 1.0.4, Neustarts) und ein
// Import, den der Core ablehnt
import { createTestAddonContext, waitFor } from "@voltgate/sdk/testing";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ImportJob } from "../src/job.js";
import { suggestMapping } from "../src/mapping.js";
import type { Report } from "../src/types.js";

const FIXTURE = resolve(import.meta.dirname, "fixtures/evcc.db");
const REPORT: Report = {
  quarters: { written: 96, skipped: 0 },
  days: { written: 12, skipped: 0 },
  sessions: { written: 2, skipped: 0, incomplete: 0 },
  finishedAt: 1_772_000_000_000,
};
let dir: string;
let path: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "evcc-job-"));
  path = join(dir, "evcc.db");
  await copyFile(FIXTURE, path);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function restored(kv: Record<string, unknown>) {
  const ctx = createTestAddonContext();
  for (const [key, value] of Object.entries(kv)) ctx.kvData.set(key, value);
  const job = new ImportJob(ctx);
  await job.restore();
  return { ctx, job, state: job.snapshot() };
}

describe("ImportJob.restore", () => {
  it("löscht eine schon importierte Datei aus dem Bestand und zeigt den Bericht", async () => {
    const file = { path, name: "evcc.db", size: 1 };
    const { ctx, state } = await restored({ file, report: REPORT });
    expect(state).toMatchObject({ phase: "done", file: null, sources: [], report: REPORT });
    expect(state.importedAt).toBe(REPORT.finishedAt);
    expect(existsSync(path)).toBe(false);
    expect(ctx.kvData.has("file")).toBe(false);
    expect(ctx.kvData.get("importedAt")).toBe(REPORT.finishedAt);
  });

  it("zeigt nach einem Neustart den Bericht ohne Datei", async () => {
    const { state } = await restored({ report: REPORT, importedAt: 5 });
    expect(state).toMatchObject({ phase: "done", report: REPORT, importedAt: 5 });
  });

  it("prüft eine noch nicht importierte Datei erneut", async () => {
    const { state } = await restored({ file: { path, name: "evcc.db", size: 1 } });
    expect(state).toMatchObject({ phase: "ready", report: null, importedAt: null });
    expect(state.sources).toHaveLength(8);
    expect(existsSync(path)).toBe(true);
  });

  it("beginnt ohne Bestand leer", async () => {
    expect((await restored({})).state).toMatchObject({ phase: "empty", importedAt: null });
  });
});

describe("ImportJob nach einem Fehler", () => {
  it("behält Datei und Quellen, der zweite Versuch gelingt ohne alten Fehler", async () => {
    const base = createTestAddonContext();
    let locked = true;
    const history: typeof base.history = {
      ...base.history,
      import: (batch) =>
        locked ? Promise.reject(new Error("database is locked")) : base.history.import(batch),
    };
    const job = new ImportJob({ ...base, history });
    await job.accept({ path, name: "evcc.db", size: 1 });
    const { sources } = job.snapshot();
    const mapping = suggestMapping(sources, [{ id: "garage", name: "Garage" }]);
    job.start(mapping);
    await waitFor(() => job.snapshot().phase === "error");
    expect(job.snapshot()).toMatchObject({
      ...{ sources, report: null, importedAt: null },
      error: { key: "evcc-import.error.importFailed", params: { message: "database is locked" } },
    });
    expect(existsSync(path)).toBe(true);

    locked = false;
    job.start(mapping);
    await waitFor(() => job.snapshot().phase === "done");
    expect(job.snapshot()).toMatchObject({ error: null, file: null, sources: [] });
    expect(existsSync(path)).toBe(false);
  });
});
