// Ablauf des Imports: Upload annehmen und prüfen, Vorschau, Import im Hintergrund mit Fortschritt,
// Bericht. Datei und Bericht stehen im KV und überstehen einen Neustart des Addons.
import { HttpError, type AddonContext, type UploadedFile } from "@voltgate/sdk/worker";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { EvccDb, EvccDbError } from "./evcc-db.js";
import { runImport, type ImportPlan } from "./importer.js";
import { groupByKey, sessionTargets } from "./mapping.js";
import { previewOf } from "./preview.js";
import { sourcesOf } from "./sources.js";
import type { ImportState, Mapping, Preview, Report } from "./types.js";

const FILE_KEY = "file";
const REPORT_KEY = "report";

export class ImportJob {
  private state: ImportState = {
    ...{ version: 0, phase: "empty", file: null, sources: [], error: null },
    ...{ progress: null, report: null },
  };
  private path: string | null = null;
  private readonly waiters = new Set<() => void>();

  constructor(private readonly ctx: AddonContext) {}

  /** Nach dem Start: letzte Datei erneut prüfen, letzten Bericht zeigen */
  async restore(): Promise<void> {
    const report = await this.ctx.kv.get<Report>(REPORT_KEY);
    const file = await this.ctx.kv.get<UploadedFile>(FILE_KEY);
    if (file && existsSync(file.path)) this.analyze(file);
    if (report) this.update({ report, phase: this.state.phase === "ready" ? "done" : "empty" });
  }

  /** Neue Datei: die vorige löschen, die neue prüfen */
  async accept(file: UploadedFile): Promise<void> {
    if (this.state.phase === "importing") return void (await rm(file.path, { force: true }));
    if (this.path && this.path !== file.path) await rm(this.path, { force: true });
    await this.ctx.kv.set(FILE_KEY, file);
    await this.ctx.kv.delete(REPORT_KEY);
    this.analyze(file);
  }

  /**
   * Eine einzige Zustandsänderung, damit der Long-Poll keinen Zwischenstand sieht. Im Log nie der
   * Dateiname (oft mit Namen oder Ort)
   */
  private analyze(file: UploadedFile): void {
    this.path = file.path;
    const upload = { name: file.name, size: file.size };
    const reset = { error: null, progress: null, report: null };
    try {
      const db = EvccDb.open(file.path);
      const sources = sourcesOf(db.entities(), db.loadpoints());
      db.close();
      this.ctx.logger.debug("evcc file checked", { sources: sources.length, size: file.size });
      this.update({ ...reset, phase: "ready", file: upload, sources });
    } catch (err) {
      if (!(err instanceof EvccDbError)) throw err;
      this.ctx.logger.info("evcc file rejected", { reason: err.reason.key });
      this.update({ ...reset, phase: "error", file: upload, sources: [], error: err.reason });
    }
  }

  preview(mapping: Mapping): Preview {
    return this.withDb((db) => previewOf(db, this.plan(mapping)));
  }

  /** Startet den Import im Hintergrund; Fehler landen im Zustand */
  start(mapping: Mapping): ImportState {
    const plan = this.plan(mapping);
    this.assertReady();
    this.update({ phase: "importing", progress: { done: 0, total: 0 }, report: null });
    this.run(plan).catch((err: unknown) => this.fail(err));
    return this.snapshot();
  }

  private async run(plan: ImportPlan): Promise<void> {
    const { timezone } = await this.ctx.location();
    const report = await this.withDbAsync((db) =>
      runImport(plan, {
        ...{ db, history: this.ctx.history, timezone, now: () => this.ctx.clock.now() },
        logger: this.ctx.logger,
        onProgress: (done, total) => this.update({ progress: { done, total } }),
      }),
    );
    await this.ctx.kv.set(REPORT_KEY, report);
    this.ctx.logger.info("evcc import finished", { ...flatReport(report) });
    this.update({ phase: "done", report });
  }

  private fail(err: unknown): void {
    this.ctx.logger.error("evcc import failed", { error: errorMessage(err) });
    const error = { key: "evcc-import.error.importFailed", params: { message: errorMessage(err) } };
    this.update({ phase: "error", error });
  }

  /** Datei und Bericht verwerfen */
  async clear(): Promise<ImportState> {
    this.assertNotImporting();
    if (this.path) await rm(this.path, { force: true });
    await this.ctx.kv.delete(FILE_KEY);
    await this.ctx.kv.delete(REPORT_KEY);
    this.path = null;
    this.update({
      phase: "empty",
      file: null,
      sources: [],
      error: null,
      progress: null,
      report: null,
    });
    return this.snapshot();
  }

  snapshot(): ImportState {
    return structuredClone(this.state);
  }

  /** Long-Poll: sofort, wenn `version > after`, sonst bei der nächsten Änderung oder nach `ms` */
  wait(after: number, ms: number): Promise<ImportState> {
    if (this.state.version > after) return Promise.resolve(this.snapshot());
    return new Promise((resolve) => {
      const done = () => {
        timer.cancel();
        this.waiters.delete(done);
        resolve(this.snapshot());
      };
      const timer = this.ctx.clock.setTimeout(done, ms);
      this.waiters.add(done);
    });
  }

  private update(change: Partial<ImportState>): void {
    this.state = { ...this.state, ...change, version: this.state.version + 1 };
    for (const waiter of [...this.waiters]) waiter();
  }

  private plan(mapping: Mapping): ImportPlan {
    const { sources } = this.state;
    return { groups: groupByKey(sources, mapping), sessions: sessionTargets(sources, mapping) };
  }

  private assertReady(): void {
    this.assertNotImporting();
    if (!this.path || this.state.sources.length === 0)
      throw new HttpError(409, "no-file", "Upload an evcc.db first");
  }

  private assertNotImporting(): void {
    if (this.state.phase === "importing")
      throw new HttpError(409, "importing", "An import is running");
  }

  private withDb<T>(use: (db: EvccDb) => T): T {
    this.assertReady();
    const db = EvccDb.open(this.path!);
    try {
      return use(db);
    } finally {
      db.close();
    }
  }

  private async withDbAsync<T>(use: (db: EvccDb) => Promise<T>): Promise<T> {
    const db = EvccDb.open(this.path!);
    try {
      return await use(db);
    } finally {
      db.close();
    }
  }
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

function flatReport(report: Report): Record<string, number> {
  return {
    quarters: report.quarters.written,
    days: report.days.written,
    sessions: report.sessions.written,
    skipped: report.quarters.skipped + report.days.skipped + report.sessions.skipped,
  };
}
