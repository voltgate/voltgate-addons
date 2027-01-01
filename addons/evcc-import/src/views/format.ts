// Anzeige-Helfer der Seite: Datum, Zahlen und Namen der Messreihen
import type { ViewContext } from "@voltgate/sdk/view";
import type { ConsumerNode } from "../mapping.js";
import type { StepInfo } from "../steps.js";

export function dateText(ctx: ViewContext, ms: number | null): string {
  if (ms === null) return "–";
  return new Intl.DateTimeFormat(ctx.locale(), { dateStyle: "medium" }).format(new Date(ms));
}

/** Tag in der Zeitzone der Anlage, z. B. „27.12.2026“ */
export function dayText(ctx: ViewContext, ms: number): string {
  const day = { day: "2-digit", month: "2-digit", year: "numeric" } as const;
  return new Intl.DateTimeFormat(ctx.locale(), { ...day, timeZone: ctx.timezone() }).format(ms);
}

/** Tag und Uhrzeit in der Zeitzone der Anlage */
export function momentText(ctx: ViewContext, ms: number): string {
  const style = { dateStyle: "medium", timeStyle: "short" } as const;
  return new Intl.DateTimeFormat(ctx.locale(), { ...style, timeZone: ctx.timezone() }).format(ms);
}

/** Kurzinfo eines Schritts */
export function infoText(ctx: ViewContext, { key, params, date, time }: StepInfo): string {
  return ctx.t(key, {
    ...params,
    ...(date !== undefined && { date: dayText(ctx, date) }),
    ...(time !== undefined && { time: momentText(ctx, time) }),
  });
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
