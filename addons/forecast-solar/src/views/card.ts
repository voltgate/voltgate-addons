// Karte für die Übersicht (`dashboard.card`): Rest der PV-Prognose für heute und Verlauf für morgen,
// mit dem Pflicht-Quellenhinweis auf Forecast.Solar. „Jetzt“ ist die Core-Zeit aus `site.live`.
import type { DatapointEntry, SiteLive } from "@voltgate/sdk/schema";
import { LiveController, type ValueSlot, type ViewContext } from "@voltgate/sdk/view";
import { css, html, LitElement, nothing } from "lit";
import { forecastOf, mergeEntries, tomorrowOf } from "../card-model.js";

export const SOURCE_URL = "https://forecast.solar/";
export const SOURCE_TITLE = "The restful API for solar production forecast data";

export class ForecastSolarCard extends LitElement {
  static override properties = { ctx: { attribute: false } };
  static override styles = css`
    .remaining {
      font-size: var(--voltgate-font-size-xl);
      font-weight: var(--voltgate-font-weight-bold);
      margin: 0;
    }
    .bars {
      display: flex;
      align-items: flex-end;
      gap: 1px;
      height: 4rem;
      margin-top: var(--voltgate-space-2);
    }
    .bar {
      flex: 1;
      min-height: 1px;
      background: var(--voltgate-color-primary);
    }
    .label,
    .source {
      color: var(--voltgate-color-muted);
      font-size: var(--voltgate-font-size-sm);
    }
  `;
  declare ctx: ViewContext;
  private readonly entries = new LiveController<DatapointEntry[]>(this, {
    topic: "datapoints",
    filter: { capability: "forecast.pv@1" },
    ctx: () => this.ctx,
    reduce: mergeEntries,
  });
  private readonly site = new LiveController<SiteLive>(this, {
    topic: "site.live",
    ctx: () => this.ctx,
  });

  override render() {
    const forecast = forecastOf(this.entries.value ?? []);
    if (forecast.slots.length === 0) return nothing;
    const tomorrow = tomorrowOf(
      forecast.slots,
      this.site.value?.ts ?? forecast.slots[0]?.start ?? 0,
    );
    return html`<voltgate-card heading=${this.ctx.t("forecast-solar.card.title")}>
      ${this.renderRemaining(forecast.remainingToday)}
      <div class="label" data-testid="forecast-tomorrow">
        ${this.ctx.t("forecast-solar.card.tomorrow", { energy: this.kwh(tomorrow.wh) })}
      </div>
      ${this.renderBars(tomorrow.slots)} ${this.renderSource()}
    </voltgate-card>`;
  }

  private renderRemaining(wh: number | null) {
    if (wh === null) return nothing;
    const text = this.ctx.t("forecast-solar.card.remaining", { energy: this.kwh(wh) });
    return html`<p class="remaining" data-testid="forecast-remaining">${text}</p>`;
  }

  private renderBars(slots: ValueSlot[]) {
    const max = Math.max(...slots.map((slot) => slot.value), 1);
    return html`<div class="bars">
      ${slots.map((slot) => {
        const height = Math.max(0, (slot.value / max) * 100).toFixed(1);
        return html`<div
          class="bar"
          style="height: ${height}%"
          title=${this.slotTitle(slot)}
        ></div>`;
      })}
    </div>`;
  }

  /** Pflicht-Quellenhinweis der freien API */
  private renderSource() {
    return html`<p class="source">
      ${this.ctx.t("forecast-solar.card.source")}
      <a href=${SOURCE_URL} title=${SOURCE_TITLE} target="_blank" rel="noopener">Forecast.Solar</a>
    </p>`;
  }

  private slotTitle(slot: ValueSlot): string {
    const time = new Intl.DateTimeFormat(this.ctx.locale(), { hour: "2-digit", minute: "2-digit" });
    return `${time.format(slot.start)}: ${Math.round(slot.value)} W`;
  }

  private kwh(wh: number): string {
    return (wh / 1000).toLocaleString(this.ctx.locale(), { maximumFractionDigits: 1 });
  }
}

customElements.define("forecast-solar-card", ForecastSolarCard);
