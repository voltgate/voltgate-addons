// Anzeige-Helfer der Seite: Datum, Zahlen und Namen der Messreihen
import type { ViewContext } from "@voltgate/sdk/view";
import type { ConsumerNode } from "../mapping.js";

export function dateText(ctx: ViewContext, ms: number | null): string {
  if (ms === null) return "–";
  return new Intl.DateTimeFormat(ctx.locale(), { dateStyle: "medium" }).format(new Date(ms));
}

export function rangeText(ctx: ViewContext, from: number | null, to: number | null): string {
  return ctx.t("evcc-import.mapping.range", { from: dateText(ctx, from), to: dateText(ctx, to) });
}

export function numberText(ctx: ViewContext, value: number, digits = 1): string {
  return new Intl.NumberFormat(ctx.locale(), { maximumFractionDigits: digits }).format(value);
}

/** `grid.power` → „Netz“, `consumer:<id>.power` → Name des Verbrauchers */
export function seriesText(ctx: ViewContext, key: string, nodes: readonly ConsumerNode[]): string {
  const consumer = /^consumer:(.+)\.power$/.exec(key)?.[1];
  if (consumer) return nodes.find((node) => node.id === consumer)?.name ?? consumer;
  return ctx.t(`evcc-import.target.${key.replace(/\.power$/, "")}`);
}
