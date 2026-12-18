// Säulen der Preiskarte als SVG: eine Säule je Stunde, Höhe linear zwischen Minimum und Maximum des
// Tages (mindestens 2 px), aktuelle Stunde in `primary`, günstige (unter dem Mittel) in `step-done`,
// sonst `border`; darunter 0, 12 und 24 h. Breite aus dem Container.
import { css, html, LitElement, svg } from "lit";
import { isCheap, mean, type HourPrice } from "../price-model.js";

const HEIGHT = 46;
const LABEL_SPACE = 16;
const MIN_BAR = 2;

export class TibberPriceBars extends LitElement {
  static override properties = {
    hours: { attribute: false },
    current: { type: Number },
    label: { type: String },
    width: { state: true },
  };
  static override styles = css`
    :host {
      display: block;
    }
    svg {
      display: block;
    }
    rect {
      fill: var(--voltgate-color-border);
    }
    rect.cheap {
      fill: var(--voltgate-color-step-done);
    }
    rect.current {
      fill: var(--voltgate-color-primary);
    }
    text {
      fill: var(--voltgate-color-muted);
      font-size: 11px;
    }
  `;
  declare hours: HourPrice[];
  /** Index der aktuellen Stunde, `-1` ohne */
  declare current: number;
  declare label: string;
  declare width: number;
  private observer?: ResizeObserver;

  constructor() {
    super();
    Object.assign(this, { hours: [], current: -1, label: "", width: 260 });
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
    return html`<svg
      role="img"
      aria-label=${this.label}
      width=${width}
      height=${HEIGHT + LABEL_SPACE}
      viewBox="0 0 ${width} ${HEIGHT + LABEL_SPACE}"
    >
      ${this.renderBars()}
      <text x="0" y=${HEIGHT + 14}>0</text>
      <text x=${width / 2} y=${HEIGHT + 14} text-anchor="middle">12</text>
      <text x=${width} y=${HEIGHT + 14} text-anchor="end">24 h</text>
    </svg>`;
  }

  private renderBars() {
    const prices = this.hours.map((hour) => hour.price);
    const known = prices.filter((price): price is number => price !== null);
    const low = Math.min(...known);
    const span = Math.max(...known) - low;
    const dayMean = mean(prices);
    const step = this.width / Math.max(1, this.hours.length);
    return this.hours.map((hour, i) => {
      if (hour.price === null) return svg``;
      const height = MIN_BAR + (span > 0 ? ((hour.price - low) / span) * (HEIGHT - MIN_BAR) : 0);
      const kind = i === this.current ? "current" : isCheap(hour.price, dayMean) ? "cheap" : "";
      return svg`<rect class=${kind} x=${round(i * step + 1)} y=${round(HEIGHT - height)}
        width=${round(Math.max(1, step - 2))} height=${round(height)} rx="2"></rect>`;
    });
  }
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

customElements.define("tibber-price-bars", TibberPriceBars);
