// Modell des Leitfadens, rein und ohne Lit: aus den Angaben des Cores und den Bestätigungen folgen je
// Schritt Zustand und Kurzinfo. Gespeichert wird davon nichts, so kann die Anzeige nicht abweichen.
import type { LogLevelStatus, ShadowStatus } from "@voltgate/sdk/schema";
import type { Confirmation, Progress } from "./types.js";

/** So viele Tage Vergleich empfiehlt die Anleitung */
export const COMPARE_DAYS = 7;
const DAY_MS = 86_400_000;
/** Beobachten nach dem Umstellen */
export const OBSERVE_MS = DAY_MS;
/** Frist, bevor evcc entfernt wird */
const KEEP_MS = 28 * DAY_MS;
export const STEP_COUNT = 9;

export type Group = "prepare" | "compare" | "switch" | "finish";
export type StepState = "done" | "open" | "locked";

/** Verbindung zu einem Tibber Pulse; `connection: null` heißt „nicht prüfbar“ */
export interface PulseFact {
  name: string;
  /** Gerät an der Verbindung, für den Link */
  asset: string | null;
  connection: "bridge" | "cloud" | null;
}

/** Alles, woraus sich der Stand ergibt */
export interface Facts {
  located: boolean;
  timezone: string;
  /** Namen der Geräte nach Funktion */
  grid: string[];
  consumers: string[];
  /** i18n-Schlüssel der Strategien mit aktivem Ziel */
  strategies: string[];
  pulses: PulseFact[];
  shadow: Pick<ShadowStatus, "dryRun" | "since" | "endedAt" | "days">;
  logLevel: Pick<LogLevelStatus, "level" | "until">;
  /** Das Addon für Benachrichtigungen läuft */
  notify: boolean;
  progress: Progress;
  importedAt: number | null;
  /** Zeit der Core-Uhr beim Laden [ms] */
  now: number;
}

/** Kurzinfo als Text-Schlüssel; `date` und `time` [ms] formatiert die Ansicht */
export interface StepInfo {
  key: string;
  params?: Record<string, number>;
  date?: number;
  time?: number;
}

export interface StepView {
  n: number;
  group: Group;
  state: StepState;
  optional: boolean;
  info: StepInfo;
}

type Status = Pick<StepView, "state" | "info">;

const info = (key: string, extra: Omit<StepInfo, "key"> = {}): StepInfo => ({
  key: `evcc-import.info.${key}`,
  ...extra,
});
const done = (value: StepInfo): Status => ({ state: "done", info: value });
const open = (value: StepInfo): Status => ({ state: "open", info: value });
const locked = (value: StepInfo): Status => ({ state: "locked", info: value });

export function stepsOf(facts: Facts): StepView[] {
  const step = (n: number, group: Group, status: Status, optional = false): StepView => ({
    ...{ n, group, optional },
    ...status,
  });
  return [
    step(1, "prepare", setupStatus(facts)),
    step(2, "prepare", pulseStatus(facts.pulses)),
    step(3, "compare", compareStatus(facts)),
    step(4, "compare", historyStatus(facts), true),
    step(5, "switch", stopStatus(facts)),
    step(6, "switch", liveStatus(facts)),
    step(7, "finish", portStatus(facts), true),
    step(8, "finish", observeStatus(facts)),
    step(9, "finish", removeStatus(facts)),
  ];
}

function setupStatus({ located, grid, consumers }: Facts): Status {
  const complete = located && grid.length > 0 && consumers.length > 0;
  return complete ? done(info("setupDone")) : open(info("setupOpen"));
}

function pulseStatus(pulses: readonly PulseFact[]): Status {
  if (pulses.length === 0) return done(info("pulseNone"));
  if (pulses.some((pulse) => pulse.connection === "cloud")) return open(info("pulseCloud"));
  if (pulses.some((pulse) => pulse.connection === null)) return open(info("pulseUnknown"));
  return done(info("pulseBridge"));
}

function compareStatus({ shadow }: Facts): Status {
  if (!shadow.dryRun) return done(info("compareOver"));
  const params = { days: shadow.days, total: COMPARE_DAYS };
  if (shadow.days >= COMPARE_DAYS) return done(info("compareDone", { params }));
  return open(info("compareDays", { params }));
}

function historyStatus({ importedAt }: Facts): Status {
  if (importedAt === null) return open(info("optional"));
  return done(info("historyDone", { date: importedAt }));
}

function stopStatus({ progress }: Facts): Status {
  return progress.confirmed.stopped ? done(info("confirmed")) : open(info("stopOpen"));
}

function liveStatus({ shadow, progress }: Facts): Status {
  if (!shadow.dryRun) return done(info("liveDone"));
  return progress.confirmed.stopped ? open(info("liveOpen")) : locked(info("liveLocked"));
}

function portStatus({ shadow, progress }: Facts): Status {
  if (progress.confirmed.port) return done(info("finished"));
  return shadow.dryRun ? locked(info("optional")) : open(info("optional"));
}

function observeStatus({ shadow, progress }: Facts): Status {
  if (progress.confirmed.observed) return done(info("confirmed"));
  if (shadow.dryRun) return locked(info("observeLocked"));
  if (shadow.endedAt === null) return open(info("observeRunning"));
  return open(info("observeSince", { time: shadow.endedAt }));
}

function removeStatus({ shadow, progress }: Facts): Status {
  if (progress.confirmed.removed) return done(info("removeDone"));
  if (shadow.dryRun) return locked(info("removeLater"));
  const date = removableAt(shadow.endedAt);
  return open(date === null ? info("removeLater") : info("removeFrom", { date }));
}

/** Frühestens dann evcc entfernen; `null` ohne bekanntes Ende des Schattenbetriebs */
export function removableAt(endedAt: number | null): number | null {
  return endedAt === null ? null : endedAt + KEEP_MS;
}

/** Erster offener Pflichtschritt, sonst der letzte */
export function currentStep(steps: readonly StepView[]): number {
  return steps.find((step) => !step.optional && step.state !== "done")?.n ?? STEP_COUNT;
}

/**
 * Bestätigungen aus einem früheren Versuch: Begann der Schattenbetrieb nach einer davon, gelten alle
 * nicht mehr. Regelt voltgate, sind nur die Schritte danach veraltet, die vor dem Ende bestätigt sind,
 * denn im Schattenbetrieb sind sie gesperrt.
 */
export function staleConfirmations({ shadow, progress }: Facts): Confirmation[] {
  const entries = Object.entries(progress.confirmed) as [Confirmation, number][];
  const before = (limit: number | null) => entries.filter(([, at]) => limit !== null && at < limit);
  if (shadow.dryRun) return before(shadow.since).length > 0 ? entries.map(([step]) => step) : [];
  return before(shadow.endedAt)
    .map(([step]) => step)
    .filter((step) => step !== "stopped");
}

/** voltgate regelt, aber niemand hat bestätigt, dass evcc gestoppt ist */
export function needsStopWarning({ shadow, progress }: Facts): boolean {
  return !shadow.dryRun && !progress.confirmed.stopped;
}

export type Controller = "evcc" | "nobody" | "voltgate";

/** Wer die Anlage gerade regelt, soweit voltgate das weiß */
export function controllerOf({ shadow, progress }: Facts): Controller {
  if (!shadow.dryRun) return "voltgate";
  return progress.confirmed.stopped ? "nobody" : "evcc";
}
