// Tagesdiagramm der PV-Karte als SVG: Prognose gestrichelt mit heller Fläche, Ist bis jetzt kräftig,
// Linie für „jetzt“, Grundlinie und Ticks 06/12/18. Breite aus dem Container, Höhe 40 px + 16 px Ticks.
import type { ValueSlot } from "@voltgate/sdk/view";
import { css, html, LitElement, svg } from "lit";
import { chartPaths, xOf } from "../chart-paths.js";

const HEIGHT = 40;
const TICK_SPACE = 16;
const TICKS = [6, 12, 18];

export class ForecastSolarPvChart extends LitElement {
  static override properties = {
    forecast: { attribute: false },
    actual: { attribute: false },
    from: { type: Number },
    to: { type: Number },
    now: { type: Number },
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
    .base {
      stroke: var(--voltgate-color-border);
    }
    text {
      fill: var(--voltgate-color-muted);
      font-size: 10px;
    }
  `;
  declare forecast: ValueSlot[];
  declare actual: ValueSlot[];
  declare from: number;
  declare to: number;
  declare now: number;
  declare label: string;
  declare width: number;
  private observer?: ResizeObserver;

  constructor() {
    super();
    Object.assign(this, {
      forecast: [],
      actual: [],
      from: 0,
      to: 1,
      now: 0,
      label: "",
      width: 270,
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
    const paths = chartPaths(this.forecast, this.actual, this.from, this.to, width, HEIGHT);
    return html`<svg
      role="img"
      aria-label=${this.label}
      width=${width}
      height=${HEIGHT + TICK_SPACE}
      viewBox="0 0 ${width} ${HEIGHT + TICK_SPACE}"
    >
      <path class="forecast-area" d=${paths.forecastArea}></path>
      <path class="forecast-line" d=${paths.forecastLine}></path>
      <path class="actual-area" d=${paths.actualArea}></path>
      <path class="actual-line" d=${paths.actualLine}></path>
      ${this.renderNow()}
      <line class="base" x1="0" y1=${HEIGHT} x2=${width} y2=${HEIGHT}></line>
      ${this.renderTicks()}
    </svg>`;
  }

  private renderNow() {
    if (this.now < this.from || this.now >= this.to) return svg``;
    const x = xOf(this.now, this.from, this.to, this.width);
    return svg`<line class="now" data-now x1=${x} y1="0" x2=${x} y2=${HEIGHT}></line>`;
  }

  /** Volle Stunden 06, 12 und 18 (bei Zeitumstellung um eine Stunde verschoben, für die Ticks genügt das) */
  private renderTicks() {
    const hour = (this.to - this.from) / 24;
    return TICKS.map((tick) => {
      const x = xOf(this.from + tick * hour, this.from, this.to, this.width);
      const text = String(tick).padStart(2, "0");
      return svg`<text x=${x} y=${HEIGHT + 13} text-anchor="middle">${text}</text>`;
    });
  }
}

customElements.define("forecast-solar-pv-chart", ForecastSolarPvChart);
