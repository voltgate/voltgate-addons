// Karte für die Übersicht (`dashboard.card`): Strompreise heute und morgen als Balken, der aktuelle
// Preis hervorgehoben. „Jetzt“ ist die Core-Zeit aus `site.live` (folgt auch dem Zeitraffer)
import type { DatapointEntry, SiteLive } from "@voltgate/sdk/schema";
import { LiveController, type ViewContext } from "@voltgate/sdk/view";
import { css, html, LitElement, nothing } from "lit";
import {
  currentSlot,
  formatPrice,
  formatTime,
  groupByDay,
  mergeEntries,
  pricesOf,
  type PriceDay,
  type PriceSlot,
} from "../price-model.js";

export class TibberPrices extends LitElement {
  static override properties = { ctx: { attribute: false } };
  static override styles = css`
    .now {
      font-size: var(--voltgate-font-size-xl);
      font-weight: var(--voltgate-font-weight-bold);
      margin: 0;
    }
    .day {
      margin-top: var(--voltgate-space-2);
    }
    .bars {
      display: flex;
      align-items: flex-end;
      gap: 1px;
      height: 4rem;
    }
    .bar {
      flex: 1;
      min-height: 1px;
      background: var(--voltgate-color-border);
    }
    .bar.current {
      background: var(--voltgate-color-primary);
    }
    .label {
      color: var(--voltgate-color-muted);
      font-size: var(--voltgate-font-size-sm);
    }
  `;
  declare ctx: ViewContext;
  private readonly prices = new LiveController<DatapointEntry[]>(this, {
    topic: "datapoints",
    filter: { capability: "tariff.prices@1" },
    ctx: () => this.ctx,
    reduce: mergeEntries,
  });
  private readonly site = new LiveController<SiteLive>(this, {
    topic: "site.live",
    ctx: () => this.ctx,
  });

  override render() {
    const { slots, currency } = pricesOf(this.prices.value ?? []);
    if (slots.length === 0) return nothing;
    const current = currentSlot(slots, this.site.value?.ts ?? null);
    const max = Math.max(...slots.map((slot) => slot.price), 0.01);
    return html`<voltgate-card heading=${this.ctx.t("tibber.card.title")}>
      ${this.renderCurrent(current, currency)}
      ${groupByDay(slots).map((day, index) => this.renderDay(day, index, max, current))}
    </voltgate-card>`;
  }

  private renderCurrent(current: PriceSlot | null, currency: string) {
    if (!current) return nothing;
    const price = formatPrice(current.price, this.ctx.locale());
    return html`<p class="now" data-testid="tibber-current">
      ${this.ctx.t("tibber.card.now", { price, currency })}
    </p>`;
  }

  private renderDay(day: PriceDay, index: number, max: number, current: PriceSlot | null) {
    const label = this.ctx.t(index === 0 ? "tibber.card.today" : "tibber.card.tomorrow");
    return html`<div class="day" data-testid="tibber-day">
      <div class="label">${label}</div>
      <div class="bars">
        ${day.slots.map((slot) => this.renderBar(slot, max, slot === current))}
      </div>
    </div>`;
  }

  private renderBar(slot: PriceSlot, max: number, isCurrent: boolean) {
    const locale = this.ctx.locale();
    const height = Math.max(0, (slot.price / max) * 100);
    const title = `${formatTime(slot.start, locale)}: ${formatPrice(slot.price, locale)} ct/kWh`;
    return html`<div
      class="bar ${isCurrent ? "current" : ""}"
      style="height: ${height.toFixed(1)}%"
      title=${title}
    ></div>`;
  }
}

customElements.define("tibber-prices", TibberPrices);
