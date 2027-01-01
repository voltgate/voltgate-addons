import { describe, expect, it } from "vitest";
import {
  controllerOf,
  currentStep,
  needsStopWarning,
  removableAt,
  staleConfirmations,
  stepsOf,
  type Facts,
} from "../src/steps.js";
import { DAY, facts, LIVE, NOW, progress, SHADOW } from "./guide-fixtures.js";

const step = (n: number, patch: Partial<Facts> = {}) => stepsOf(facts(patch))[n - 1];
const brief = (n: number, patch: Partial<Facts> = {}) => {
  const { state, info } = step(n, patch);
  return `${state} ${info.key.replace("evcc-import.info.", "")}`;
};
const pulse = (connection: "bridge" | "cloud" | null) => ({
  ...{ name: "Pulse", asset: "pulse", connection },
});

describe("stepsOf", () => {
  it("nennt neun Schritte in vier Gruppen, 4 und 7 freiwillig", () => {
    const steps = stepsOf(facts());
    expect(steps.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(steps.map((s) => s.group[0]).join("")).toBe("ppccssfff");
    expect(steps.filter((s) => s.optional).map((s) => s.n)).toEqual([4, 7]);
  });

  it("Schritt 1 braucht Standort, Netzanschluss und einen Verbraucher", () => {
    expect(brief(1)).toBe("done setupDone");
    expect(brief(1, { located: false })).toBe("open setupOpen");
    expect(brief(1, { grid: [] })).toBe("open setupOpen");
    expect(brief(1, { consumers: [] })).toBe("open setupOpen");
  });

  it("Schritt 2 richtet sich nach den Verbindungen der Pulse", () => {
    expect(brief(2)).toBe("done pulseNone");
    expect(brief(2, { pulses: [pulse("bridge")] })).toBe("done pulseBridge");
    expect(brief(2, { pulses: [pulse("bridge"), pulse("cloud")] })).toBe("open pulseCloud");
    expect(brief(2, { pulses: [pulse(null)] })).toBe("open pulseUnknown");
  });

  it("Schritt 3 zählt sieben Tage", () => {
    expect(brief(3)).toBe("done compareDone");
    expect(step(3, { shadow: { ...SHADOW, days: 6 } })).toMatchObject({
      state: "open",
      info: { params: { days: 6, total: 7 } },
    });
    expect(brief(3, { shadow: LIVE })).toBe("done compareOver");
  });

  it("Schritt 4 ist nach einem Import erledigt", () => {
    expect(brief(4)).toBe("open optional");
    expect(step(4, { importedAt: 5 })).toMatchObject({ state: "done", info: { date: 5 } });
  });

  it("Schritt 6 ist ohne Bestätigung aus Schritt 5 gesperrt", () => {
    expect([brief(5), brief(6)]).toEqual(["open stopOpen", "locked liveLocked"]);
    const stopped = { progress: progress({ stopped: NOW }) };
    expect([brief(5, stopped), brief(6, stopped)]).toEqual(["done confirmed", "open liveOpen"]);
    expect(brief(6, { shadow: LIVE })).toBe("done liveDone");
  });

  it("Schritte 7 bis 9 öffnen sich nach dem Umstellen", () => {
    expect([7, 8, 9].map((n) => step(n).state)).toEqual(["locked", "locked", "locked"]);
    expect([7, 8, 9].map((n) => brief(n, { shadow: LIVE }))).toEqual([
      "open optional",
      "open observeSince",
      "open removeFrom",
    ]);
    const shadow = { ...LIVE, endedAt: null };
    expect([8, 9].map((n) => brief(n, { shadow }))).toEqual([
      "open observeRunning",
      "open removeLater",
    ]);
    const all = progress({ port: NOW, observed: NOW, removed: NOW });
    expect([7, 8, 9].map((n) => brief(n, { shadow: LIVE, progress: all }))).toEqual([
      "done finished",
      "done confirmed",
      "done removeDone",
    ]);
  });
});

describe("currentStep", () => {
  it("überspringt freiwillige Schritte", () => {
    expect(currentStep(stepsOf(facts({ located: false })))).toBe(1);
    expect(currentStep(stepsOf(facts()))).toBe(5);
    const shadow = LIVE;
    expect(currentStep(stepsOf(facts({ shadow, progress: progress({ stopped: 1 }) })))).toBe(8);
  });

  it("bleibt am Ende beim letzten Schritt", () => {
    const all = progress({ stopped: 1, observed: NOW, removed: NOW });
    expect(currentStep(stepsOf(facts({ shadow: LIVE, progress: all })))).toBe(9);
  });
});

describe("staleConfirmations", () => {
  const stale = (patch: Partial<Facts>) => staleConfirmations(facts(patch));

  it("verwirft alle, wenn der Schattenbetrieb nach einer davon begann", () => {
    const old = progress({ stopped: SHADOW.since - 1, port: NOW });
    expect(stale({ progress: old })).toEqual(["stopped", "port"]);
    expect(stale({ progress: progress({ stopped: SHADOW.since + 1 }) })).toEqual([]);
    expect(stale({ progress: old, shadow: { ...SHADOW, since: null } })).toEqual([]);
  });

  it("verwirft beim Regeln nur die späteren Schritte von vor dem Umstellen", () => {
    const before = LIVE.endedAt - 1;
    const mixed = progress({ stopped: before, port: before, observed: LIVE.endedAt + 1 });
    expect(stale({ shadow: LIVE, progress: mixed })).toEqual(["port"]);
    expect(stale({ shadow: { ...LIVE, endedAt: null }, progress: mixed })).toEqual([]);
  });
});

describe("Warnung und Zuständigkeit", () => {
  it("warnt nur, wenn voltgate ohne Bestätigung regelt", () => {
    const stopped = progress({ stopped: 1 });
    expect(needsStopWarning(facts())).toBe(false);
    expect(needsStopWarning(facts({ shadow: LIVE }))).toBe(true);
    expect(needsStopWarning(facts({ shadow: LIVE, progress: stopped }))).toBe(false);
    expect(controllerOf(facts())).toBe("evcc");
    expect(controllerOf(facts({ progress: stopped }))).toBe("nobody");
    expect(controllerOf(facts({ shadow: LIVE }))).toBe("voltgate");
  });

  it("gibt evcc 28 Tage nach dem Umstellen zum Entfernen frei", () => {
    expect(removableAt(NOW)).toBe(NOW + 28 * DAY);
    expect(removableAt(null)).toBeNull();
  });
});
