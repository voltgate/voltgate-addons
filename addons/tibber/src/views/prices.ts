// Karte „Strompreis · Tibber“ für die Übersicht (`dashboard.card`), Aufbau wie „Heute“: Säulen je
// Stunde über einen oder zwei Tage, Zeitachse und unten die Leiste mit dem Preis jetzt, der
// günstigsten Stunde und den Mittelwerten. Beim Anordnen wählt der Benutzer im Kopf 1 oder 2 Tage
// (`options.days`). Solange Tibber die Preise für morgen nicht veröffentlicht hat, steht in der
// zweiten Hälfte ein Hinweis. „Jetzt“ ist die Core-Zeit aus `site.live` (folgt dem Zeitraffer),
// Tage in der Zeitzone der Anlage. Über einer Säule steht in der Leiste statt „Jetzt“ deren Stunde
// mit ihrem Preis.
import type { DatapointEntry, SiteLive } from "@voltgate/sdk/schema";
import {
  addDays,
  CARD_OPTIONS_EVENT,
  dayOf,
  LiveController,
  timeOfDay,
  type CardOptions,
  type CardOptionsDetail,
  type ViewContext,
} from "@voltgate/sdk/view";
import {
  cardDays,
  dayAxis,
  dayCardStyles,
  dayLegend,
  daysSwitch,
  statStrip,
  type StatItem,
} from "@voltgate/ui";
import { css, html, LitElement, nothing } from "lit";
import {
  cheapestHour,
  currentSlot,
  formatPrice,
  hourlyOf,
  mean,
  mergeEntries,
  pricesOf,
  tomorrowMin,
  type HourPrice,
  type PriceSlot,
} from "../price-model.js";
import "./price-bars.js";
import type { HoverEvent } from "./price-bars.js";

/** Stunden von heute und morgen, aktuelle Stunde und ob es Preise für morgen gibt */
interface PriceDays {
  today: HourPrice[];
  tomorrow: HourPrice[];
  current: number;
  /** Niedrigster Preis von morgen, `null` solange Tibber ihn nicht veröffentlicht hat */
  tomorrowMin: number | null;
}

/** Stunden im Diagramm: heute bzw. heute und morgen */
function hoursOf(prices: PriceDays, days: 1 | 2): HourPrice[] {
  return days === 2 ? [...prices.today, ...prices.tomorrow] : prices.today;
}

export class TibberPrices extends LitElement {
  static override properties = {
    ctx: { attribute: false },
    arranging: { type: Boolean },
    options: { attribute: false },
    hover: { state: true },
  };
  static override styles = [
    dayCardStyles,
    css`
      :host {
        display: block;
        height: 100%;
      }
      .pending {
        position: absolute;
        top: 0;
        right: 0;
        bottom: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0 var(--voltgate-space-2);
        border-radius: var(--voltgate-radius-xs);
        background: repeating-linear-gradient(
          135deg,
          var(--voltgate-color-surface-sunken) 0 6px,
          var(--voltgate-color-neutral-subtle) 6px 12px
        );
        color: var(--voltgate-color-muted);
        font-size: var(--voltgate-font-size-hint);
        text-align: center;
      }
    `,
  ];
  declare ctx: ViewContext;
  /** Die Übersicht wird angeordnet: Zeitraum wählbar */
  declare arranging: boolean;
  /** Einstellungen des Benutzers, `{days: 2}` = heute und morgen */
  declare options: CardOptions;
  /** Index der Stunde unter dem Zeiger (heute, dann morgen), `-1` ohne */
  declare hover: number;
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

  constructor() {
    super();
    this.arranging = false;
    this.options = {};
    this.hover = -1;
  }

  override render() {
    const { slots } = pricesOf(this.prices.value ?? []);
    if (slots.length === 0) return nothing;
    const now = this.site.value?.ts ?? slots[0]?.start ?? 0;
    const days = cardDays(this.options);
    const prices = this.priceDays(slots, now);
    const stats = this.stats(currentSlot(slots, now), prices, days);
    return html`<voltgate-card fill heading=${this.ctx.t("tibber.card.title")}>
      ${this.arranging ? daysSwitch(days, (next) => this.choose(next)) : nothing}
      ${this.renderChart(prices, days)} ${dayAxis(days)}
      ${statStrip([this.hoverStat(prices, days) ?? stats[0], ...stats.slice(1)])}
    </voltgate-card>`;
  }

  /** Stunde unter dem Zeiger statt „Jetzt“, z. B. „Morgen 13–14 Uhr“ mit ihrem Preis */
  private hoverStat(prices: PriceDays, days: 1 | 2): StatItem | null {
    const hour = hoursOf(prices, days)[this.hover];
    if (!hour || hour.price === null) return null;
    const key = this.hover >= prices.today.length ? "hoursTomorrow" : "hours";
    const label = this.ctx.t(`tibber.card.${key}`, this.hourRange(hour));
    return {
      label,
      value: this.ct(hour.price),
      lead: true,
      tone: "primary",
      testId: "tibber-current",
    };
  }

  private priceDays(slots: PriceSlot[], now: number): PriceDays {
    const tz = this.ctx.timezone();
    const day = dayOf(now, tz);
    const today = hourlyOf(slots, day, tz);
    const tomorrow = hourlyOf(slots, addDays(day, 1), tz);
    const current = today.findIndex((hour) => hour.start <= now && now < hour.end);
    return { today, tomorrow, current, tomorrowMin: tomorrowMin(slots, now, tz) };
  }

  private renderChart(prices: PriceDays, days: 1 | 2) {
    const hours = hoursOf(prices, days);
    // Leere Legende: die Säulen beginnen auf der Höhe der Diagramme in „Heute“ und „PV-Prognose“
    return html`${dayLegend()}
      <div class="day-plot">
        <tibber-price-bars
          .hours=${hours}
          current=${prices.current}
          split=${days === 2 ? prices.today.length : 0}
          label=${this.chartLabel(hours, days)}
          @tibber-hover=${(event: HoverEvent) => (this.hover = event.detail.index)}
        ></tibber-price-bars>
        ${days === 2 && prices.tomorrowMin === null ? this.renderPending(prices, hours) : nothing}
      </div>`;
  }

  /** Hinweis über der zweiten Hälfte, solange Tibber die Preise für morgen nicht veröffentlicht hat */
  private renderPending(prices: PriceDays, hours: HourPrice[]) {
    const left = (prices.today.length / Math.max(1, hours.length)) * 100;
    return html`<div class="pending" style="left: ${left}%" data-testid="tibber-pending">
      ${this.ctx.t("tibber.card.pendingChart")}
    </div>`;
  }

  /** Leiste: jetzt, dann günstigste Stunde, Ø heute und morgen ab bzw. Ø heute und morgen */
  private stats(current: PriceSlot | null, prices: PriceDays, days: 1 | 2): StatItem[] {
    const now = current === null ? "–" : this.ct(current.price);
    const lead = { ...this.stat("now", now, "current"), lead: true, tone: "primary" };
    const average = this.stat("average", this.averageText(prices.today), "average");
    if (days === 2) return [lead, average, ...this.tomorrowStats(prices)];
    const cheapest = this.cheapestText(prices.today, prices.current);
    return [lead, this.stat("cheapest", cheapest, "cheapest"), average, this.tomorrowStat(prices)];
  }

  /** Günstigste Stunde und Mittel von morgen, „–“ solange Tibber nichts veröffentlicht hat */
  private tomorrowStats(prices: PriceDays): StatItem[] {
    const known = prices.tomorrowMin !== null;
    const cheapest = known ? this.cheapestText(prices.tomorrow, -1) : "–";
    const average = known ? this.averageText(prices.tomorrow) : "–";
    return [
      this.stat("tomorrowCheapest", cheapest, "tomorrow-cheapest"),
      this.stat("tomorrowAverage", average, "tomorrow-average"),
    ];
  }

  /** „Morgen ab 4,1 ct“ bzw. „Morgen ab ca. 13 Uhr“, solange Tibber nichts veröffentlicht hat */
  private tomorrowStat({ tomorrowMin }: PriceDays): StatItem {
    if (tomorrowMin === null)
      return this.stat("tomorrow", this.ctx.t("tibber.card.pending"), "tomorrow");
    return this.stat("tomorrowFrom", this.ct(tomorrowMin), "tomorrow");
  }

  private stat(key: string, value: string, testId: string): StatItem {
    return { label: this.ctx.t(`tibber.card.stat.${key}`), value, testId: `tibber-${testId}` };
  }

  /** „13–14 Uhr“ ab der Stunde `current` (heute) bzw. vom ganzen Tag; „jetzt“, wenn es die aktuelle ist */
  private cheapestText(hours: HourPrice[], current: number): string {
    const cheapest = cheapestHour(hours, Math.max(0, current));
    const hour = cheapest === null ? undefined : hours[cheapest];
    if (!hour) return "–";
    if (cheapest === current) return this.ctx.t("tibber.card.cheapestNow");
    return this.ctx.t("tibber.card.hours", this.hourRange(hour));
  }

  /** `{from: "13", to: "14"}`; Mitternacht am Ende als 24 */
  private hourRange(hour: HourPrice): { from: string; to: string } {
    const to = this.hourText(hour.end);
    return { from: this.hourText(hour.start), to: to === "0" ? "24" : to };
  }

  private averageText(hours: HourPrice[]): string {
    const average = mean(hours.map((hour) => hour.price));
    return average === null ? "–" : this.ct(average);
  }

  private chartLabel(hours: HourPrice[], days: 1 | 2): string {
    const prices = hours.map((hour) => hour.price).filter((p): p is number => p !== null);
    if (prices.length === 0) return "";
    const locale = this.ctx.locale();
    const range = {
      min: formatPrice(Math.min(...prices), locale),
      max: formatPrice(Math.max(...prices), locale),
    };
    return this.ctx.t(days === 2 ? "tibber.card.chartTwoDays" : "tibber.card.chart", range);
  }

  /** Neue Einstellungen an die Übersicht; sie speichert und setzt `options` */
  private choose(days: 1 | 2): void {
    const detail: CardOptionsDetail = { options: { ...this.options, days } };
    this.dispatchEvent(
      new CustomEvent(CARD_OPTIONS_EVENT, { detail, bubbles: true, composed: true }),
    );
  }

  private ct(price: number): string {
    return `${formatPrice(price, this.ctx.locale())} ct`;
  }

  /** Volle Stunde in der Zeitzone der Anlage ohne führende Null, z. B. `13` */
  private hourText(ts: number): string {
    return String(Number(timeOfDay(ts, this.ctx.timezone()).slice(0, 2)));
  }
}

customElements.define("tibber-prices", TibberPrices);
