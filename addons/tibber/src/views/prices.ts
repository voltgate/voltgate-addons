// Karte „Strompreis · Tibber“ für die Übersicht (`dashboard.card`): Preis jetzt groß, darunter die
// günstigste Stunde ab jetzt, Säulen je Stunde des Tages und „morgen ab …“, sobald Tibber die Preise
// für morgen veröffentlicht hat. „Jetzt“ ist die Core-Zeit aus `site.live` (folgt dem Zeitraffer),
// Tage in der Zeitzone der Anlage.
import type { DatapointEntry, SiteLive } from "@voltgate/sdk/schema";
import { dayOf, LiveController, timeOfDay, type ViewContext } from "@voltgate/sdk/view";
import { css, html, LitElement, nothing } from "lit";
import {
  cheapestHour,
  currentSlot,
  formatPrice,
  hourlyOf,
  mergeEntries,
  pricesOf,
  tomorrowMin,
  type HourPrice,
  type PriceSlot,
} from "../price-model.js";
import "./price-bars.js";

export class TibberPrices extends LitElement {
  static override properties = { ctx: { attribute: false } };
  static override styles = css`
    .now {
      font-size: var(--voltgate-font-size-title);
      font-weight: var(--voltgate-font-weight-heavy);
    }
    .hint,
    .tomorrow {
      display: block;
      color: var(--voltgate-color-muted);
      font-size: var(--voltgate-font-size-hint);
    }
    tibber-price-bars {
      margin-top: var(--voltgate-space-2);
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
    const { slots } = pricesOf(this.prices.value ?? []);
    if (slots.length === 0) return nothing;
    const now = this.site.value?.ts ?? slots[0]?.start ?? 0;
    const hours = hourlyOf(slots, dayOf(now, this.ctx.timezone()), this.ctx.timezone());
    const index = hours.findIndex((hour) => hour.start <= now && now < hour.end);
    return html`<voltgate-card heading=${this.ctx.t("tibber.card.title")}>
      ${this.renderNow(currentSlot(slots, now), hours, index)}
      <tibber-price-bars
        .hours=${hours}
        current=${index}
        label=${this.chartLabel(hours)}
      ></tibber-price-bars>
      ${this.renderTomorrow(slots, now)}
    </voltgate-card>`;
  }

  private renderNow(current: PriceSlot | null, hours: HourPrice[], index: number) {
    if (!current) return nothing;
    const price = formatPrice(current.price, this.ctx.locale());
    return html`<div>
      <span class="now" data-testid="tibber-current">${price} ct</span>
      <span class="hint" data-testid="tibber-hint">${this.hintText(hours, index)}</span>
    </div>`;
  }

  /** „jetzt · günstigste Stunde 13–14 Uhr“ bzw. „jetzt am günstigsten“ */
  private hintText(hours: HourPrice[], index: number): string {
    const { t } = this.ctx;
    const cheapest = cheapestHour(hours, index);
    if (cheapest === null) return t("tibber.card.now");
    if (cheapest === index) return t("tibber.card.cheapestNow");
    const hour = hours[cheapest];
    if (!hour) return t("tibber.card.now");
    const to = this.hourText(hour.end);
    const range = { from: this.hourText(hour.start), to: to === "0" ? "24" : to };
    return `${t("tibber.card.now")} · ${t("tibber.card.cheapest", range)}`;
  }

  private renderTomorrow(slots: PriceSlot[], now: number) {
    const min = tomorrowMin(slots, now, this.ctx.timezone());
    if (min === null) return nothing;
    const price = formatPrice(min, this.ctx.locale());
    return html`<span class="tomorrow" data-testid="tibber-tomorrow"
      >${this.ctx.t("tibber.card.tomorrowFrom", { price })}</span
    >`;
  }

  private chartLabel(hours: HourPrice[]): string {
    const prices = hours.map((hour) => hour.price).filter((p): p is number => p !== null);
    if (prices.length === 0) return "";
    const locale = this.ctx.locale();
    const range = {
      min: formatPrice(Math.min(...prices), locale),
      max: formatPrice(Math.max(...prices), locale),
    };
    return this.ctx.t("tibber.card.chart", range);
  }

  /** Volle Stunde in der Zeitzone der Anlage ohne führende Null, z. B. `13` */
  private hourText(ts: number): string {
    return String(Number(timeOfDay(ts, this.ctx.timezone()).slice(0, 2)));
  }
}

customElements.define("tibber-prices", TibberPrices);
