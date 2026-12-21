// Diagramm der PV-Karte als SVG: Prognose gestrichelt mit heller Fläche, Ist bis jetzt kräftig,
// Linie für „jetzt“, bei zwei Tagen eine Linie an der Tagesgrenze (`split`), Grundlinie. Breite aus
// dem Container, Höhe wie alle Tageskarten (`DAY_CHART_HEIGHT`), oben frei für die Legende der Karte
// (`DAY_LEGEND_SPACE`); die Achse zeichnet die Karte.
import type { ValueSlot } from "@voltgate/sdk/view";
import { DAY_CHART_HEIGHT, DAY_LEGEND_SPACE } from "@voltgate/ui";
import { css, html, LitElement, svg } from "lit";
import { chartPaths, xOf } from "../chart-paths.js";

const HEIGHT = DAY_CHART_HEIGHT;
/** Höhe der Kurven unter der Legende */
const PLOT = DAY_CHART_HEIGHT - DAY_LEGEND_SPACE;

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
  };
  static override styles = css`
    :host {
      display: block;
    }
    svg {
      display: block;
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
  private observer?: ResizeObserver;

  constructor() {
    super();
    Object.assign(this, {
      ...{ forecast: [], actual: [], from: 0, to: 1, now: 0, split: 0 },
      ...{ label: "", width: 270 },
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
    >
      <g transform="translate(0 ${DAY_LEGEND_SPACE})">
        <path class="forecast-area" d=${paths.forecastArea}></path>
        <path class="forecast-line" d=${paths.forecastLine}></path>
        <path class="actual-area" d=${paths.actualArea}></path>
        <path class="actual-line" d=${paths.actualLine}></path>
      </g>
      ${this.renderLine("split", this.split)} ${this.renderLine("now", this.now)}
      <line class="base" x1="0" y1=${HEIGHT - 0.5} x2=${width} y2=${HEIGHT - 0.5}></line>
    </svg>`;
  }

  /** Senkrechte Linie zum Zeitpunkt `ts`, nur innerhalb des Bereichs */
  private renderLine(kind: "now" | "split", ts: number) {
    if (ts <= this.from || ts >= this.to) return svg``;
    const x = xOf(ts, this.from, this.to, this.width);
    return svg`<line class=${kind} data-line=${kind} x1=${x} y1="0" x2=${x} y2=${HEIGHT}></line>`;
  }
}

customElements.define("forecast-solar-pv-chart", ForecastSolarPvChart);
