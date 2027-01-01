// Import in Blöcken: je Messreihe die 15-Minuten-Slots und Tage (summiert über alle zugeordneten
// Meter), danach die Sitzungen der Ladepunkte. Jeder Block ist ein Aufruf von `history.import`.
import {
  dayOf,
  type AddonHistory,
  type HistoryImport,
  type HistoryImportResult,
  type Logger,
} from "@voltgate/sdk/worker";
import { dayEnergy, quarterEnergy, sessionOf } from "./convert.js";
import type { EvccDb } from "./evcc-db.js";
import type { KeyGroup } from "./mapping.js";
import type { Report } from "./types.js";

/** Zeilen pro Block (unter `HISTORY_IMPORT_MAX_ROWS` und der Nachrichtengröße von 1 MB) */
export const BLOCK = 2000;

export interface ImportPlan {
  groups: KeyGroup[];
  /** Ladepunkt-Titel → Verbraucher-Knoten */
  sessions: Map<string, string>;
}

export interface ImportOptions {
  db: EvccDb;
  history: Pick<AddonHistory, "import">;
  timezone: string;
  now: () => number;
  onProgress: (done: number, total: number) => void;
  /** Je Block eine Debug-Zeile mit Art und Zahlen */
  logger: Logger;
}

/** Zeilen insgesamt, für den Fortschritt */
export function totalRows(db: EvccDb, plan: ImportPlan): number {
  const perGroup = plan.groups.map(
    (g) => db.count("meters", g.meters) + db.count("meters_daily", g.meters),
  );
  const sessions = db.sessionTotals([...plan.sessions.keys()]).count;
  return perGroup.reduce((a, b) => a + b, 0) + sessions;
}

export async function runImport(plan: ImportPlan, options: ImportOptions): Promise<Report> {
  const run = new ImportRun(options, totalRows(options.db, plan));
  for (const group of plan.groups) {
    await run.quarters(group);
    await run.days(group);
  }
  await run.sessions(plan.sessions);
  return run.report();
}

class ImportRun {
  private done = 0;
  private readonly counts = {
    quarters: { written: 0, skipped: 0 },
    days: { written: 0, skipped: 0 },
    sessions: { written: 0, skipped: 0, incomplete: 0, running: 0 },
  };

  constructor(
    private readonly options: ImportOptions,
    private readonly total: number,
  ) {
    options.onProgress(0, total);
  }

  async quarters({ key, kind, meters }: KeyGroup): Promise<void> {
    for (let after = -1; ;) {
      const rows = this.options.db.slots(meters, after, BLOCK);
      if (rows.length === 0) return;
      const quarters = rows.map((r) => ({
        ...{ key, ts: r.ts * 1000 },
        energy: quarterEnergy(kind, r.energy, r.ret),
      }));
      await this.send({ quarters }, rows.length);
      after = rows[rows.length - 1].ts;
    }
  }

  async days({ key, kind, meters }: KeyGroup): Promise<void> {
    const { db, timezone } = this.options;
    for (let after = -1; ;) {
      const rows = db.days(meters, after, BLOCK);
      if (rows.length === 0) return;
      const days = rows.map((r) => ({
        ...{ key, day: dayOf(r.day * 1000, timezone), ...dayEnergy(kind, r.energy, r.ret) },
        cost: key === "grid.power" ? r.cost : null,
      }));
      await this.send({ days }, rows.length);
      after = rows[rows.length - 1].day;
    }
  }

  async sessions(targets: Map<string, string>): Promise<void> {
    this.counts.sessions.running = this.options.db.runningSessions([...targets.keys()]);
    for (let after = 0; targets.size > 0;) {
      const rows = this.options.db.sessions([...targets.keys()], after, BLOCK);
      if (rows.length === 0) return;
      const sessions = rows.flatMap((row) => {
        const session = sessionOf(row, targets.get(row.loadpoint) ?? "");
        if (!session) this.counts.sessions.incomplete++;
        return session ? [session] : [];
      });
      await this.send({ sessions }, rows.length);
      after = rows[rows.length - 1].id;
    }
  }

  report(): Report {
    return { ...this.counts, finishedAt: this.options.now() };
  }

  private async send(batch: HistoryImport, rows: number): Promise<void> {
    const result = await this.options.history.import(batch);
    this.logBatch(batch, rows, result);
    this.add(result);
    this.done += rows;
    this.options.onProgress(this.done, this.total);
  }

  private logBatch(batch: HistoryImport, rows: number, result: HistoryImportResult): void {
    const kind = Object.keys(batch).join(",");
    const { written, skipped } = result;
    const skippedRows = skipped.quarters + skipped.days + skipped.sessions;
    this.options.logger.debug("evcc import batch", {
      ...{ kind, rows, quarters: written.quarters, days: written.days },
      ...{ sessions: written.sessions, skipped: skippedRows },
    });
  }

  private add({ written, skipped }: HistoryImportResult): void {
    for (const kind of ["quarters", "days", "sessions"] as const) {
      this.counts[kind].written += written[kind];
      this.counts[kind].skipped += skipped[kind];
    }
  }
}
