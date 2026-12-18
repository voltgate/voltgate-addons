// Pfade des PV-Diagramms (rein, ohne DOM): Prognose und Ist als Linie und Fläche über einem Tag,
// x linear in der Zeit von `from` bis `to`, y linear von 0 bis zum größten Wert plus 8 %
import type { ValueSlot } from "@voltgate/sdk/view";

export interface ChartPaths {
  forecastArea: string;
  forecastLine: string;
  actualArea: string;
  actualLine: string;
}

interface Frame {
  from: number;
  to: number;
  width: number;
  height: number;
  max: number;
}

export function chartPaths(
  forecast: readonly ValueSlot[],
  actual: readonly ValueSlot[],
  from: number,
  to: number,
  width: number,
  height: number,
): ChartPaths {
  const inDay = (slots: readonly ValueSlot[]) => slots.filter((s) => s.end > from && s.start < to);
  const ownForecast = inDay(forecast);
  const ownActual = inDay(actual);
  const peak = Math.max(0, ...[...ownForecast, ...ownActual].map((s) => s.value));
  const frame = { from, to, width, height, max: peak > 0 ? peak * 1.08 : 1 };
  const [forecastArea, forecastLine] = shapeOf(ownForecast, frame);
  const [actualArea, actualLine] = shapeOf(ownActual, frame);
  return { forecastArea, forecastLine, actualArea, actualLine };
}

/** Fläche und Linie einer Reihe */
function shapeOf(slots: readonly ValueSlot[], frame: Frame): [string, string] {
  const points = pointsOf(slots, frame);
  return [areaOf(points, frame), lineOf(points)];
}

/** x-Position eines Zeitpunkts, auf die Breite begrenzt */
export function xOf(ts: number, from: number, to: number, width: number): number {
  const ratio = (ts - from) / (to - from);
  return round(Math.min(1, Math.max(0, ratio)) * width);
}

/** Ein Punkt je Slot in dessen Mitte */
function pointsOf(slots: readonly ValueSlot[], frame: Frame): [number, number][] {
  return slots.map((slot) => {
    const x = xOf((slot.start + slot.end) / 2, frame.from, frame.to, frame.width);
    const y = frame.height - (Math.max(0, slot.value) / frame.max) * frame.height;
    return [x, round(y)];
  });
}

function lineOf(points: [number, number][]): string {
  return points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join(" ");
}

/** Linie, geschlossen über die Grundlinie */
function areaOf(points: [number, number][], frame: Frame): string {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return "";
  return `${lineOf(points)} L${last[0]} ${frame.height} L${first[0]} ${frame.height} Z`;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
