// Säulen der Preiskarte als SVG: eine Säule je Stunde über einen oder zwei Tage, Höhe linear
// zwischen Minimum und Maximum der bekannten Preise (mindestens 2 px), aktuelle Stunde in `primary`,
// günstige (unter dem Mittel) in `step-done`, sonst `border`; vergangene Stunden blasser. Bei zwei
// Tagen eine Linie vor der ersten Stunde von morgen (`split`). Breite aus dem Container, Höhe wie
// alle Tageskarten (`DAY_CHART_HEIGHT`); die Achse zeichnet die Karte. Unter dem Zeiger ist die
// Säule hervorgehoben; `tibber-hover` meldet ihren Index (`-1` beim Verlassen) an die Karte.
import { DAY_CHART_HEIGHT } from "@voltgate/ui";
import { css, html, LitElement, svg } from "lit";
import { isCheap, mean, type HourPrice } from "../price-model.js";

const HEIGHT = DAY_CHART_HEIGHT;
const MIN_BAR = 2;

/** Ereignis an die Karte: Index der Stunde unter dem Zeiger, `-1` ohne */
export const HOVER_EVENT = "tibber-hover";
export type HoverEvent = CustomEvent<{ index: number }>;

/** Stunde unter dem Zeiger bei `x` px von links, `-1` außerhalb oder ohne Preis */
export function hourAt(hours: readonly HourPrice[], x: number, width: number): number {
  if (width <= 0 || x < 0 || x >= width) return -1;
  const index = Math.floor((x / width) * hours.length);
  return hours[index]?.price == null ? -1 : index;
}

export class TibberPriceBars extends LitElement {
  static override properties = {
    hours: { attribute: false },
    current: { type: Number },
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
    rect.hover {
      fill: var(--voltgate-color-text);
    }
    line {
      stroke: var(--voltgate-color-checkbox-border);
    }
  `;
  declare hours: HourPrice[];
  /** Index der aktuellen Stunde, `-1` ohne */
  declare current: number;
  /** Index der ersten Stunde von morgen, `0` bei einem Tag */
  declare split: number;
  declare label: string;
  declare width: number;
  /** Index der Säule unter dem Zeiger, `-1` ohne */
  declare hover: number;
  private observer?: ResizeObserver;

  constructor() {
    super();
    Object.assign(this, { hours: [], current: -1, split: 0, label: "", width: 260, hover: -1 });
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
      height=${HEIGHT}
      viewBox="0 0 ${width} ${HEIGHT}"
      preserveAspectRatio="none"
      @pointermove=${this.onPointer}
      @pointerdown=${this.onPointer}
      @pointerleave=${() => this.setHover(-1)}
    >
      ${this.renderBars()} ${this.renderSplit()}
    </svg>`;
  }

  /** Säule unter dem Zeiger; die Breite aus dem Layout, falls sie noch nicht gemessen ist */
  private onPointer(event: PointerEvent): void {
    const box = (event.currentTarget as Element).getBoundingClientRect();
    const width = box.width > 0 ? box.width : this.width;
    this.setHover(hourAt(this.hours, event.clientX - box.left, width));
  }

  private setHover(index: number): void {
    if (index === this.hover) return;
    this.hover = index;
    this.dispatchEvent(new CustomEvent(HOVER_EVENT, { detail: { index } }));
  }

  private renderBars() {
    const prices = this.hours.map((hour) => hour.price);
    const known = prices.filter((price): price is number => price !== null);
    const low = Math.min(...known);
    const span = Math.max(...known) - low;
    const average = mean(prices);
    const step = this.step();
    return this.hours.map((hour, i) => {
      if (hour.price === null) return svg``;
      const height = MIN_BAR + (span > 0 ? ((hour.price - low) / span) * (HEIGHT - MIN_BAR) : 0);
      return svg`<rect class=${this.kindOf(hour.price, i, average)} x=${round(i * step + 1)}
        y=${round(HEIGHT - height)} width=${round(Math.max(1, step - 2))} height=${round(height)}
        rx="2"></rect>`;
    });
  }

  /** Klasse einer Säule: `hover`, `current` bzw. `cheap`; vergangene Stunden bleiben voll sichtbar */
  private kindOf(price: number, index: number, average: number | null): string {
    if (index === this.hover) return "hover";
    return index === this.current ? "current" : isCheap(price, average) ? "cheap" : "";
  }

  private renderSplit() {
    if (this.split <= 0 || this.split >= this.hours.length) return svg``;
    const x = round(this.split * this.step());
    return svg`<line data-split x1=${x} y1="0" x2=${x} y2=${HEIGHT}></line>`;
  }

  private step(): number {
    return this.width / Math.max(1, this.hours.length);
  }
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

customElements.define("tibber-price-bars", TibberPriceBars);
