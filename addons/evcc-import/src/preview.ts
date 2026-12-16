// Vorschau vor dem Import: je Messreihe Anzahl der Slots und Tage, Energie in voltgate-Richtung und
// Zeitraum; dazu Anzahl und Energie der Sitzungen
import { dayEnergy } from "./convert.js";
import type { EvccDb } from "./evcc-db.js";
import type { ImportPlan } from "./importer.js";
import type { KeyGroup } from "./mapping.js";
import type { Preview, PreviewRow } from "./types.js";

export function previewOf(db: EvccDb, plan: ImportPlan): Preview {
  const ranges: number[] = [];
  const rows = plan.groups.map((group) => {
    const totals = db.totals(group.meters);
    for (const ts of [totals.first, totals.last]) if (ts !== null) ranges.push(ts);
    return rowOf(db, group, totals.energy, totals.ret);
  });
  const sessions = db.sessionTotals([...plan.sessions.keys()]);
  return {
    from: ranges.length > 0 ? Math.min(...ranges) : null,
    to: ranges.length > 0 ? Math.max(...ranges) : null,
    rows,
    sessions: { count: sessions.count, energyKwh: kwh(sessions.energy) },
  };
}

function rowOf(db: EvccDb, group: KeyGroup, energy: number, ret: number): PreviewRow {
  const { importWh, exportWh } = dayEnergy(group.kind, energy, ret);
  return {
    key: group.key,
    slots: db.count("meters", group.meters),
    days: db.count("meters_daily", group.meters),
    importKwh: kwh(importWh / 1000),
    exportKwh: kwh(exportWh / 1000),
  };
}

const kwh = (value: number) => Math.round(value * 100) / 100;
