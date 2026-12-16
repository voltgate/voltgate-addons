// Lesender Zugriff auf eine hochgeladene evcc.db (node:sqlite, readOnly): Schema prüfen, Entities,
// Ladepunkte, Slots, Tage und Sitzungen in Blöcken (Keyset über ts, day bzw. id)
import type { Reason } from "@voltgate/sdk/schema";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { EvccSession } from "./convert.js";

/** Tabellen und Spalten, die der Import aus evcc 0.321 liest */
export const REQUIRED_COLUMNS: Record<string, string[]> = {
  sessions: ["id", "created", "finished", "loadpoint", "charged_kwh", "charge_duration"],
  entities: ["id", "group", "name", "title"],
  meters: ["meter", "ts", "energy", "return_energy"],
  meters_daily: ["day", "meter", "energy", "return_energy", "cost"],
};
/** Spalten von `meters` vor der Umbenennung in evcc (`val`, `import`/`export`) */
const OLD_METER_COLUMNS = ["val", "import", "pos"];

/** Datei ist keine evcc.db im erwarteten Schema; `reason` ist der Text für die Seite */
export class EvccDbError extends Error {
  constructor(readonly reason: Reason) {
    super(reason.key);
  }
}

type Row = Record<string, SQLInputValue>;

/** Textspalte; NULL und Binärdaten als leerer Text */
function text(value: SQLInputValue | undefined): string {
  if (typeof value === "string") return value;
  return typeof value === "number" || typeof value === "bigint" ? String(value) : "";
}

export class EvccDb {
  private constructor(private readonly db: DatabaseSync) {}

  /** Öffnet nur lesend und prüft das Schema; wirft `EvccDbError` */
  static open(path: string): EvccDb {
    let db: DatabaseSync;
    try {
      db = new DatabaseSync(path, { readOnly: true });
      db.prepare("SELECT count(*) FROM sqlite_master").get();
    } catch {
      // Keine SQLite-Datei (oder beschädigt): erwarteter Fehler, als Text für die Seite
      throw new EvccDbError({ key: "evcc-import.error.notSqlite" });
    }
    const evcc = new EvccDb(db);
    evcc.guard(() => evcc.checkSchema());
    return evcc;
  }

  close(): void {
    this.db.close();
  }

  private guard(check: () => void): void {
    try {
      check();
    } catch (err) {
      this.db.close();
      throw err;
    }
  }

  private columns(table: string): string[] {
    const rows = this.db.prepare(`PRAGMA table_info("${table}")`).all() as Row[];
    return rows.map((row) => text(row.name));
  }

  private checkSchema(): void {
    const meters = this.columns("meters");
    if (OLD_METER_COLUMNS.some((column) => meters.includes(column)))
      throw new EvccDbError({ key: "evcc-import.error.oldSchema" });
    const missing = Object.entries(REQUIRED_COLUMNS).flatMap(([table, required]) => {
      const present = this.columns(table);
      if (present.length === 0) return [table];
      return required.filter((c) => !present.includes(c)).map((c) => `${table}.${c}`);
    });
    if (missing.length > 0)
      throw new EvccDbError({
        key: "evcc-import.error.schema",
        params: { missing: missing.join(", ") },
      });
  }

  /** Entities mit Anzahl und Zeitraum ihrer Slots */
  entities(): EntityRow[] {
    const sql = `SELECT e.id, e."group" AS grp, e.name, e.title, COUNT(m.ts) AS slots,
      MIN(m.ts) AS first, MAX(m.ts) AS last FROM entities e
      LEFT JOIN meters m ON m.meter = e.id GROUP BY e.id ORDER BY e.id`;
    return (this.db.prepare(sql).all() as Row[]).map((row) => ({
      ...{ id: Number(row.id), group: text(row.grp), name: text(row.name) },
      ...{ title: text(row.title) || text(row.name), slots: Number(row.slots) },
      ...{ first: seconds(row.first), last: seconds(row.last) },
    }));
  }

  /** Ladepunkte aus `sessions` (Titel) mit Anzahl der Sitzungen */
  loadpoints(): LoadpointRow[] {
    const sql = `SELECT loadpoint, COUNT(*) AS sessions, MIN(created) AS first,
      MAX(created) AS last FROM sessions GROUP BY loadpoint ORDER BY loadpoint`;
    return (this.db.prepare(sql).all() as Row[]).map((row) => ({
      ...{ title: text(row.loadpoint), sessions: Number(row.sessions) },
      ...{ first: row.first, last: row.last },
    }));
  }

  /** Summe der Slots mehrerer Meter je Zeitpunkt, nach `after` [s], höchstens `limit` */
  slots(meters: readonly number[], after: number, limit: number): SlotRow[] {
    const sql = `SELECT ts, SUM(energy) AS energy, SUM(return_energy) AS ret FROM meters
      WHERE meter IN (${marks(meters)}) AND ts > ? GROUP BY ts ORDER BY ts LIMIT ?`;
    const rows = this.db.prepare(sql).all(...meters, after, limit) as Row[];
    return rows.map((row) => ({ ts: Number(row.ts), energy: num(row.energy), ret: num(row.ret) }));
  }

  /** Summe der Tage mehrerer Meter je Tag, nach `after` [s]; Kosten nur, wo evcc sie hat */
  days(meters: readonly number[], after: number, limit: number): DailyRow[] {
    const sql = `SELECT day, SUM(energy) AS energy, SUM(return_energy) AS ret, SUM(cost) AS cost
      FROM meters_daily WHERE meter IN (${marks(meters)}) AND day > ? GROUP BY day ORDER BY day
      LIMIT ?`;
    return (this.db.prepare(sql).all(...meters, after, limit) as Row[]).map((row) => ({
      ...{ day: Number(row.day), energy: num(row.energy), ret: num(row.ret) },
      cost: row.cost === null ? null : Number(row.cost),
    }));
  }

  /** Sitzungen der Ladepunkte `titles` mit Id > `after` */
  sessions(titles: readonly string[], after: number, limit: number): EvccSession[] {
    const sql = `SELECT id, created, finished, loadpoint, charged_kwh, charge_duration,
      solar_percentage, price FROM sessions WHERE loadpoint IN (${marks(titles)}) AND id > ?
      ORDER BY id LIMIT ?`;
    return this.db.prepare(sql).all(...titles, after, limit) as unknown as EvccSession[];
  }

  /** Anzahl und Energie [kWh] der Sitzungen der Ladepunkte `titles` */
  sessionTotals(titles: readonly string[]): { count: number; energy: number } {
    const sql = `SELECT COUNT(*) AS n, SUM(charged_kwh) AS energy FROM sessions
      WHERE loadpoint IN (${marks(titles)})`;
    const row = this.db.prepare(sql).get(...titles) as Row;
    return { count: Number(row.n), energy: num(row.energy) };
  }

  /** Anzahl der Zeitpunkte bzw. Tage über mehrere Meter (für Fortschritt und Vorschau) */
  count(table: "meters" | "meters_daily", meters: readonly number[]): number {
    const column = table === "meters" ? "ts" : "day";
    const sql = `SELECT COUNT(DISTINCT ${column}) AS n FROM ${table} WHERE meter IN (${marks(meters)})`;
    return Number((this.db.prepare(sql).get(...meters) as Row).n);
  }

  /** Summen [kWh] und Zeitraum [s] der Slots mehrerer Meter */
  totals(meters: readonly number[]): SlotTotals {
    const sql = `SELECT SUM(energy) AS energy, SUM(return_energy) AS ret, MIN(ts) AS first,
      MAX(ts) AS last FROM meters WHERE meter IN (${marks(meters)})`;
    const row = this.db.prepare(sql).get(...meters) as Row;
    return {
      energy: num(row.energy),
      ret: num(row.ret),
      first: seconds(row.first),
      last: seconds(row.last),
    };
  }
}

export interface EntityRow {
  id: number;
  group: string;
  name: string;
  title: string;
  slots: number;
  first: number | null;
  last: number | null;
}

export interface LoadpointRow {
  title: string;
  sessions: number;
  /** `created` wie gespeichert (Text mit Zone) */
  first: unknown;
  last: unknown;
}

export interface SlotRow {
  ts: number;
  energy: number;
  ret: number;
}

export interface DailyRow {
  day: number;
  energy: number;
  ret: number;
  cost: number | null;
}

export interface SlotTotals {
  energy: number;
  ret: number;
  first: number | null;
  last: number | null;
}

const marks = (values: readonly unknown[]) => values.map(() => "?").join(", ") || "NULL";
const num = (value: unknown) => (value === null || value === undefined ? 0 : Number(value));
/** Unix-Sekunden → ms */
const seconds = (value: unknown) =>
  value === null || value === undefined ? null : Number(value) * 1000;
