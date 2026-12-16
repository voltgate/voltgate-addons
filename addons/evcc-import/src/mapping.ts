// Zuordnung evcc → voltgate: Vorschläge nach Titel (für die Seite), Prüfung und Gruppierung nach
// Messreihe (für den Import). Ohne Node-Abhängigkeiten, damit die Seite es mitbündeln kann.
import type { Mapping, SourceItem } from "./types.js";

/** Verbraucher-Knoten der Anlage (aus `GET /api/v1/consumers`) */
export interface ConsumerNode {
  id: string;
  name: string;
}

/** Feste Ziele übernehmen, Verbraucher nach gleichem bzw. enthaltenem Titel vorschlagen */
export function suggestMapping(sources: readonly SourceItem[], nodes: readonly ConsumerNode[]) {
  const mapping: Mapping = {};
  for (const item of sources) {
    mapping[item.source] = item.kind === "consumer" ? suggestNode(item.title, nodes) : item.kind;
  }
  return mapping;
}

const normalized = (text: string) => text.toLowerCase().replace(/[^a-z0-9äöüß]/g, "");

function suggestNode(title: string, nodes: readonly ConsumerNode[]): string | null {
  const wanted = normalized(title);
  if (wanted === "") return null;
  const names = nodes.map((node) => ({ id: node.id, names: [node.name, node.id].map(normalized) }));
  const exact = names.find((node) => node.names.includes(wanted));
  const partial = names.find((node) =>
    node.names.some((name) => name !== "" && (name.includes(wanted) || wanted.includes(name))),
  );
  return (exact ?? partial)?.id ?? null;
}

/** Messreihe in voltgate für eine Quelle mit Ziel; `null`, wenn sie nicht übernommen wird */
export function keyOf(item: SourceItem, target: string | null | undefined): string | null {
  if (!target) return null;
  if (item.kind !== "consumer") return target === item.kind ? `${item.kind}.power` : null;
  return /^[a-z0-9][a-z0-9-]{0,62}$/.test(target) ? `consumer:${target}.power` : null;
}

/** Messreihe mit allen Metern, die in sie fließen (mehrere PV-Anlagen → `pv.power`) */
export interface KeyGroup {
  key: string;
  kind: SourceItem["kind"];
  meters: number[];
}

export function groupByKey(sources: readonly SourceItem[], mapping: Mapping): KeyGroup[] {
  const groups = new Map<string, KeyGroup>();
  for (const item of sources) {
    const key = keyOf(item, mapping[item.source]);
    if (!key || item.entities.length === 0) continue;
    const group = groups.get(key) ?? { key, kind: item.kind, meters: [] };
    group.meters.push(...item.entities);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Ladepunkt-Titel → Verbraucher-Knoten für die Sitzungen */
export function sessionTargets(sources: readonly SourceItem[], mapping: Mapping) {
  const targets = new Map<string, string>();
  for (const item of sources) {
    const node = mapping[item.source];
    if (item.group === "loadpoint" && item.sessions > 0 && keyOf(item, node) && node)
      targets.set(item.title, node);
  }
  return targets;
}
