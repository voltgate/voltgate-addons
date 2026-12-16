// Quellen der Zuordnung aus Entities und Ladepunkten: Netz, PV, Speicher und Haus gehen auf feste
// Messreihen, Ladepunkte (Metrik und Sitzungen gleichen Titels) und Verbraucher auf Knoten
import { parseEvccTime } from "./convert.js";
import type { EntityRow, LoadpointRow } from "./evcc-db.js";
import type { SourceItem, TargetKind } from "./types.js";

const FIXED: Record<string, TargetKind> = {
  grid: "grid",
  pv: "pv",
  battery: "battery",
  home: "home",
};
/** Gruppen, deren Energie zu einem Verbraucher-Knoten gehört (ohne Ladepunkte) */
const CONSUMER_GROUPS = new Set(["consumer", "meter"]);

export function sourcesOf(entities: readonly EntityRow[], loadpoints: readonly LoadpointRow[]) {
  const fixed = entities.filter((e) => FIXED[e.group] && e.slots > 0).map(fixedItem);
  const consumers = entities
    .filter((e) => CONSUMER_GROUPS.has(e.group) && e.slots > 0)
    .map(consumerItem);
  return [...fixed, ...loadpointItems(entities, loadpoints), ...consumers];
}

function base(entity: EntityRow, kind: TargetKind): SourceItem {
  return {
    ...{ source: `entity:${entity.id}`, kind, group: entity.group, title: entity.title },
    ...{ entities: [entity.id], slots: entity.slots, sessions: 0 },
    ...{ first: entity.first, last: entity.last },
  };
}

const fixedItem = (entity: EntityRow) => base(entity, FIXED[entity.group] ?? "home");
const consumerItem = (entity: EntityRow) => base(entity, "consumer");

/** Ein Eintrag pro Ladepunkt-Titel aus Metrik oder Sitzungen */
function loadpointItems(entities: readonly EntityRow[], loadpoints: readonly LoadpointRow[]) {
  const metrics = entities.filter((e) => e.group === "loadpoint");
  const titles = [...new Set([...metrics.map((e) => e.title), ...loadpoints.map((l) => l.title)])];
  return titles.map((title): SourceItem => {
    const own = metrics.filter((e) => e.title === title);
    const sessions = loadpoints.find((l) => l.title === title);
    const times = [
      ...own.flatMap((e) => [e.first, e.last]),
      parseEvccTime(sessions?.first),
      parseEvccTime(sessions?.last),
    ].filter((ts): ts is number => ts !== null);
    return {
      ...{ source: `loadpoint:${title}`, kind: "consumer", group: "loadpoint", title },
      ...{ entities: own.map((e) => e.id), slots: sum(own.map((e) => e.slots)) },
      ...{ sessions: sessions?.sessions ?? 0, first: min(times), last: max(times) },
    };
  });
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const min = (values: number[]) => (values.length > 0 ? Math.min(...values) : null);
const max = (values: number[]) => (values.length > 0 ? Math.max(...values) : null);
