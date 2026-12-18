// Karte „PV-Prognose“ für die Übersicht (`dashboard.card`): Prognose für heute groß, daneben die
// Erzeugung bisher mit Abweichung, Tagesdiagramm (Prognose und Ist), Legende und „morgen“. Tage in der
// Zeitzone der Anlage, „jetzt“ ist die Core-Zeit aus `site.live`. Ist-Werte aus der Historie, alle
// fünf Minuten neu; fehlen sie, entfallen nur Ist und „bisher“. Link auf die Quelle Forecast.Solar.
import type { DatapointEntry, HistorySeries, SeriesPoint, SiteLive } from "@voltgate/sdk/schema";
import { LiveController, type ValueSlot, type ViewContext } from "@voltgate/sdk/view";
import { css, html, LitElement, nothing } from "lit";
import {
  actualOf,
  actualSlots,
  dayRange,
  deviation,
  forecastOf,
  forecastUntil,
  mergeEntries,
  todayTotal,
  tomorrowTotal,
} from "../card-model.js";
import "./pv-chart.js";

export const SOURCE_URL = "https://forecast.solar/";
export const SOURCE_TITLE = "The restful API for solar production forecast data";
const RELOAD_MS = 5 * 60_000;

interface Actual {
  /** Tag, für den die Punkte gelten (Beginn in ms) */
  from: number;
  points: SeriesPoint[];
}

export class ForecastSolarCard extends LitElement {
  static override properties = { ctx: { attribute: false }, actual: { state: true } };
  static override styles = css`
    .head {
      display: flex;
      align-items: baseline;
      gap: var(--voltgate-space-2);
      flex-wrap: wrap;
    }
    .value {
      font-size: var(--voltgate-font-size-title-mobile);
      font-weight: var(--voltgate-font-weight-heavy);
      white-space: nowrap;
    }
    .hint,
    .foot {
      color: var(--voltgate-color-muted);
      font-size: var(--voltgate-font-size-hint);
    }
    forecast-solar-pv-chart {
      margin: var(--voltgate-space-2) 0 2px;
    }
    .foot {
      display: flex;
      align-items: center;
      gap: 14px;
    }
    .foot span {
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .foot i {
      width: 14px;
      border-top: 2px dashed var(--voltgate-color-pv);
    }
    .foot i.actual {
      border-top: 2.5px solid var(--voltgate-color-pv);
    }
    .foot .tomorrow {
      margin-left: auto;
    }
    a {
      color: var(--voltgate-color-muted);
      font-size: var(--voltgate-font-size-hint);
    }
  `;
  declare ctx: ViewContext;
  declare actual: Actual | null;
  private loadedAt = 0;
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

  constructor() {
    super();
    this.actual = null;
  }

  /** Ist-Werte beim ersten bekannten „jetzt“ laden, danach alle fünf Minuten der Anlagenzeit */
  protected override willUpdate(): void {
    const now = this.site.value?.ts;
    if (now === undefined || (this.loadedAt > 0 && now - this.loadedAt < RELOAD_MS)) return;
    this.loadedAt = now;
    void this.loadActual(now);
  }

  override render() {
    const slots = forecastOf(this.entries.value ?? []).slots;
    if (slots.length === 0) return nothing;
    const now = this.site.value?.ts ?? slots[0]?.start ?? 0;
    const { t } = this.ctx;
    return html`<voltgate-card heading=${t("forecast-solar.card.title")}>
      <a slot="actions" href=${SOURCE_URL} title=${SOURCE_TITLE} target="_blank" rel="noopener"
        >Forecast.Solar</a
      >
      ${this.renderHead(slots, now)} ${this.renderChart(slots, now)} ${this.renderFoot(slots, now)}
    </voltgate-card>`;
  }

  private renderHead(slots: ValueSlot[], now: number) {
    const total = this.kwh(todayTotal(slots, now, this.ctx.timezone()));
    return html`<div class="head">
      <span class="value" data-testid="forecast-today">${total} kWh</span>
      <span class="hint" data-testid="forecast-hint">${this.hintText(slots, now)}</span>
    </div>`;
  }

  /** „heute · bisher 18,4 (+21 %)“; ohne Ist nur „heute“, ohne Prognose bis jetzt ohne Prozent */
  private hintText(slots: ValueSlot[], now: number): string {
    const { t } = this.ctx;
    const actual = this.todayActual(now);
    if (actual === null) return t("forecast-solar.card.today");
    const percent = deviation(actual, forecastUntil(slots, now, this.ctx.timezone()));
    const soFar = t("forecast-solar.card.soFar", { energy: this.kwh(actual, 1) });
    const diff = percent === null ? "" : ` (${this.percent(percent)})`;
    return `${t("forecast-solar.card.today")} · ${soFar}${diff}`;
  }

  private renderChart(slots: ValueSlot[], now: number) {
    const { from, to } = dayRange(now, this.ctx.timezone());
    const actual = this.actual?.from === from ? actualSlots(this.actual.points) : [];
    return html`<forecast-solar-pv-chart
      .forecast=${slots}
      .actual=${actual}
      from=${from}
      to=${to}
      now=${now}
      label=${this.chartLabel(slots, now)}
    ></forecast-solar-pv-chart>`;
  }

  private chartLabel(slots: ValueSlot[], now: number): string {
    const forecast = this.kwh(todayTotal(slots, now, this.ctx.timezone()));
    const actual = this.todayActual(now);
    if (actual === null) return this.ctx.t("forecast-solar.card.chart", { forecast });
    const params = { forecast, actual: this.kwh(actual, 1) };
    return this.ctx.t("forecast-solar.card.chartActual", params);
  }

  private renderFoot(slots: ValueSlot[], now: number) {
    const { t } = this.ctx;
    const tomorrow = this.kwh(tomorrowTotal(slots, now, this.ctx.timezone()));
    return html`<div class="foot">
      <span><i></i>${t("forecast-solar.card.forecast")}</span>
      <span><i class="actual"></i>${t("forecast-solar.card.actual")}</span>
      <span class="tomorrow" data-testid="forecast-tomorrow"
        ><voltgate-icon name="cloudsun" size="15"></voltgate-icon>${t(
          "forecast-solar.card.tomorrow",
          { energy: tomorrow },
        )}</span
      >
    </div>`;
  }

  /** Erzeugung des heutigen Tages bisher [Wh] oder `null` */
  private todayActual(now: number): number | null {
    const { from } = dayRange(now, this.ctx.timezone());
    return this.actual?.from === from ? actualOf(this.actual.points) : null;
  }

  private async loadActual(now: number): Promise<void> {
    const { from } = dayRange(now, this.ctx.timezone());
    const query = `key=pv.power&from=${from}&to=${now}&resolution=15m`;
    try {
      const result = await this.ctx.api<HistorySeries>(`/api/v1/history/series?${query}`);
      const points = result.series.find((s) => s.key === "pv.power")?.points ?? [];
      this.actual = { from, points };
    } catch {
      // Bewusst still: Ohne Historie zeigt die Karte nur die Prognose (Plan T4, Phase 5)
      this.actual = null;
    }
  }

  /** kWh mit höchstens `digits` Nachkommastellen; ab 10 kWh ganze Zahlen, wenn `digits` fehlt */
  private kwh(wh: number, digits?: number): string {
    const max = digits ?? (wh >= 10_000 ? 0 : 1);
    return (wh / 1000).toLocaleString(this.ctx.locale(), { maximumFractionDigits: max });
  }

  private percent(value: number): string {
    const format = { style: "percent", signDisplay: "exceptZero" } as const;
    return new Intl.NumberFormat(this.ctx.locale(), format).format(value / 100);
  }
}

customElements.define("forecast-solar-card", ForecastSolarCard);
