// Diagramm der PV-Karte als SVG: Prognose gestrichelt mit heller Fläche, Ist bis jetzt kräftig,
// Linie für „jetzt“, bei zwei Tagen eine Linie an der Tagesgrenze (`split`), Grundlinie. Breite aus
// dem Container, Höhe wie alle Tageskarten (`DAY_CHART_HEIGHT`), oben frei für die Legende der Karte
// (`DAY_LEGEND_SPACE`); die Achse zeichnet die Karte. Unter dem Zeiger steht eine Linie;
// `forecast-solar-hover` meldet den Zeitpunkt (`null` beim Verlassen) an die Karte.
import type { ValueSlot } from "@voltgate/sdk/view";
import { DAY_CHART_HEIGHT, DAY_LEGEND_SPACE } from "@voltgate/ui";
import { css, html, LitElement, svg } from "lit";
import { chartPaths, xOf, type ChartPaths } from "../chart-paths.js";

const HEIGHT = DAY_CHART_HEIGHT;
/** Höhe der Kurven unter der Legende */
const PLOT = DAY_CHART_HEIGHT - DAY_LEGEND_SPACE;

/** Ereignis an die Karte: Zeitpunkt unter dem Zeiger [ms], `null` ohne */
export const HOVER_EVENT = "forecast-solar-hover";
export type HoverEvent = CustomEvent<{ ts: number | null }>;

/** Zeitpunkt bei `x` px von links im Bereich `from`…`to`, `null` außerhalb */
export function timeAt(x: number, width: number, from: number, to: number): number | null {
  if (width <= 0 || x < 0 || x >= width) return null;
  return Math.round(from + (x / width) * (to - from));
}

/** Prognose und Ist als Fläche und Linie unter der Legende */
function renderCurves(paths: ChartPaths) {
  return svg`<g transform="translate(0 ${DAY_LEGEND_SPACE})">
    <path class="forecast-area" d=${paths.forecastArea}></path>
    <path class="forecast-line" d=${paths.forecastLine}></path>
    <path class="actual-area" d=${paths.actualArea}></path>
    <path class="actual-line" d=${paths.actualLine}></path>
  </g>`;
}

export class ForecastSolarPvChart extends LitElement {
  static override properties = {
    forecast: { attribute: false },
    actual: { attribute: false },
    from: { type: Number },
    to: { type: Number },
    now: { type: Number },
    split: { type: Number },
    label: { type: String },
    width: { state: true },
    hover: { state: true },
  };
  static override styles = css`
    :host {
      display: block;
    }
    /* Volle Breite per CSS: das Diagramm hält die Karte nicht auf einer früheren Breite fest */
    svg {
      display: block;
      width: 100%;
      overflow: visible;
    }
    .forecast-area {
      fill: color-mix(in srgb, var(--voltgate-color-pv) 22%, transparent);
    }
    .forecast-line {
      fill: none;
      stroke: var(--voltgate-color-pv);
      stroke-width: 1.5;
      stroke-dasharray: 4 3;
    }
    .actual-area {
      fill: color-mix(in srgb, var(--voltgate-color-pv) 55%, transparent);
    }
    .actual-line {
      fill: none;
      stroke: var(--voltgate-color-pv);
      stroke-width: 2.2;
    }
    .now {
      stroke: var(--voltgate-color-muted);
      stroke-dasharray: 2 2;
    }
    .split {
      stroke: var(--voltgate-color-checkbox-border);
    }
    .hover {
      stroke: var(--voltgate-color-text);
    }
    .base {
      stroke: var(--voltgate-color-border);
    }
  `;
  declare forecast: ValueSlot[];
  declare actual: ValueSlot[];
  declare from: number;
  declare to: number;
  declare now: number;
  /** Beginn des zweiten Tages, `0` bei einem Tag */
  declare split: number;
  declare label: string;
  declare width: number;
  /** Zeitpunkt unter dem Zeiger, `null` ohne */
  declare hover: number | null;
  private observer?: ResizeObserver;

  constructor() {
    super();
    Object.assign(this, {
      ...{ forecast: [], actual: [], from: 0, to: 1, now: 0, split: 0 },
      ...{ label: "", width: 270, hover: null },
    });
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (typeof ResizeObserver === "undefined") return;
    this.observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry?.contentRect.width ?? 0);
      if (width > 0 && width !== this.width) this.width = width;
    });
    this.observer.observe(this);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.observer?.disconnect();
  }

  override render() {
    const { width } = this;
    const paths = chartPaths(this.forecast, this.actual, this.from, this.to, width, PLOT);
    return html`<svg
      role="img"
      aria-label=${this.label}
      width=${width}
      height=${HEIGHT}
      viewBox="0 0 ${width} ${HEIGHT}"
      preserveAspectRatio="none"
      @pointermove=${this.onPointer}
      @pointerdown=${this.onPointer}
      @pointerleave=${() => this.setHover(null)}
    >
      ${renderCurves(paths)} ${this.renderLine("split", this.split)}
      ${this.renderLine("now", this.now)}
      ${this.hover === null ? svg`` : this.renderLine("hover", this.hover)}
      <line class="base" x1="0" y1=${HEIGHT - 0.5} x2=${width} y2=${HEIGHT - 0.5}></line>
    </svg>`;
  }

  /** Zeitpunkt unter dem Zeiger; die Breite aus dem Layout, falls sie noch nicht gemessen ist */
  private onPointer(event: PointerEvent): void {
    const box = (event.currentTarget as Element).getBoundingClientRect();
    const width = box.width > 0 ? box.width : this.width;
    this.setHover(timeAt(event.clientX - box.left, width, this.from, this.to));
  }

  private setHover(ts: number | null): void {
    if (ts === this.hover) return;
    this.hover = ts;
    this.dispatchEvent(new CustomEvent(HOVER_EVENT, { detail: { ts } }));
  }

  /** Senkrechte Linie zum Zeitpunkt `ts`, nur innerhalb des Bereichs */
  private renderLine(kind: "now" | "split" | "hover", ts: number) {
    if (ts <= this.from || ts >= this.to) return svg``;
    const x = xOf(ts, this.from, this.to, this.width);
    return svg`<line class=${kind} data-line=${kind} x1=${x} y1="0" x2=${x} y2=${HEIGHT}></line>`;
  }
}

customElements.define("forecast-solar-pv-chart", ForecastSolarPvChart);
