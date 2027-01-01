// Gemeinsame Typen von Worker und Seite: Quellen aus der evcc.db, Zuordnung, Vorschau, Bericht und
// Fortschritt des Umstiegs
import type { Reason } from "@voltgate/sdk/schema";

/** Ziel in voltgate: feste Messreihe der Anlage oder ein Verbraucher-Knoten */
export type TargetKind = "grid" | "pv" | "battery" | "home" | "consumer";

/** Eine Zeile der Zuordnung: evcc-Entity bzw. Ladepunkt (Metrik und Sitzungen) */
export interface SourceItem {
  /** `entity:<id>` oder `loadpoint:<titel>` */
  source: string;
  kind: TargetKind;
  /** evcc-Gruppe (`grid`, `pv`, `battery`, `home`, `loadpoint`, `consumer`, `meter`) */
  group: string;
  title: string;
  /** Ids in `entities` bzw. `meters.meter` */
  entities: number[];
  /** 15-Minuten-Slots in `meters` */
  slots: number;
  sessions: number;
  /** Erster und letzter Zeitpunkt [ms] */
  first: number | null;
  last: number | null;
}

/**
 * Zuordnung `source` → Ziel: bei festen Zielen die Art selbst (z. B. `grid`), bei Verbrauchern die
 * Knoten-Id; `null` heißt „nicht übernehmen“
 */
export type Mapping = Record<string, string | null>;

export interface PreviewRow {
  key: string;
  slots: number;
  days: number;
  /** Positive bzw. negative Richtung in voltgate [kWh] */
  importKwh: number;
  exportKwh: number;
}

export interface Preview {
  from: number | null;
  to: number | null;
  rows: PreviewRow[];
  sessions: { count: number; energyKwh: number };
}

export interface Counts {
  written: number;
  skipped: number;
}

export interface Report {
  quarters: Counts;
  days: Counts;
  /**
   * `incomplete`: ohne Beginn oder Ende, `running`: lief bei der Sicherung noch (beide nicht
   * übernommen; `running` fehlt in Berichten bis 1.0.4)
   */
  sessions: Counts & { incomplete: number; running?: number };
  finishedAt: number;
}

export type Phase = "empty" | "analyzing" | "ready" | "importing" | "done" | "error";

/** Zustand für die Seite (`GET state`); `version` zählt jede Änderung (Long-Poll) */
export interface ImportState {
  version: number;
  phase: Phase;
  file: { name: string; size: number } | null;
  sources: SourceItem[];
  error: Reason | null;
  progress: { done: number; total: number } | null;
  report: Report | null;
  /** Ende des letzten erfolgreichen Imports [ms]; bleibt bei einer neuen Datei und beim Verwerfen */
  importedAt: number | null;
}

/** Wie evcc installiert ist; danach richten sich die Befehle */
export const INSTALLS = ["package", "docker", "homeassistant"] as const;
export type Install = (typeof INSTALLS)[number];

/** Schritte, die nur der Nutzer bestätigen kann */
export const CONFIRMATIONS = ["stopped", "port", "observed", "removed"] as const;
export type Confirmation = (typeof CONFIRMATIONS)[number];

export interface Progress {
  install: Install;
  /** Zeitpunkt der Bestätigung [ms] */
  confirmed: Partial<Record<Confirmation, number>>;
}

/** `GET progress`: dazu die Zeit der Core-Uhr, denn die Seite hat keine eigene */
export interface ProgressInfo extends Progress {
  now: number;
}
