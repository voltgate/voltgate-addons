// Karte „PV-Prognose“ für die Übersicht (`dashboard.card`), Aufbau wie „Heute“: Diagramm über einen
// oder zwei Tage (Prognose und Ist, Linien für jetzt und die Tagesgrenze), Zeitachse und unten die
// Leiste mit heute, bisher, Abweichung bzw. zusammen und morgen. Beim Anordnen wählt der Benutzer
// im Kopf 1 oder 2 Tage (`options.days`), sonst steht dort der Link auf Forecast.Solar. Tage in der
// Zeitzone der Anlage, „jetzt“ ist die Core-Zeit aus `site.live`. Ist-Werte aus der Historie, alle
// fünf Minuten neu; fehlen sie, entfallen nur Ist, bisher und Abweichung. Dachflächen ohne Prognose
// (Fehler bei Forecast.Solar, erste Abfrage noch offen) nennt ein Hinweis; fehlen alle, zeigt die Karte
// nur ihn statt zu verschwinden. Die Flächen kommen aus der Geräteliste, ebenfalls alle fünf Minuten.
// Unter dem Zeiger stehen in der Leiste statt „Heute“ und „Bisher“ Prognose und Ist zu dieser Zeit.
import type {
  DatapointEntry,
  DeviceInfo,
  DeviceList,
  HistorySeries,
  SeriesPoint,
  SiteLive,
} from "@voltgate/sdk/schema";
import {
  CARD_OPTIONS_EVENT,
  LiveController,
  mergeDatapoints,
  slotAt,
  timeOfDay,
  type CardOptions,
  type CardOptionsDetail,
  type ValueSlot,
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
  actualOf,
  actualSlots,
  coverageOf,
  dayRange,
  deviation,
  forecastOf,
  forecastUntil,
  todayTotal,
  tomorrowTotal,
  type Coverage,
} from "../card-model.js";
import "./pv-chart.js";
import type { HoverEvent } from "./pv-chart.js";

export const SOURCE_URL = "https://forecast.solar/";
export const SOURCE_TITLE = "The restful API for solar production forecast data";
const RELOAD_MS = 5 * 60_000;

interface Actual {
  /** Tag, für den die Punkte gelten (Beginn in ms) */
  from: number;
  points: SeriesPoint[];
}

/** Werte des Tages in Wh; `null` ohne Ist */
interface DayValues {
  today: number;
  tomorrow: number;
  actual: number | null;
  percent: number | null;
}

export class ForecastSolarCard extends LitElement {
  static override properties = {
    ctx: { attribute: false },
    arranging: { type: Boolean },
    options: { attribute: false },
    actual: { state: true },
    devices: { state: true },
    hover: { state: true },
  };
  static override styles = [
    dayCardStyles,
    css`
      :host {
        display: block;
        height: 100%;
      }
      a {
        color: var(--voltgate-color-muted);
        font-size: var(--voltgate-font-size-hint);
      }
      /* Striche 4 px, Lücken 3 px wie im Diagramm; einen so kurzen dashed-Rahmen zeichnet Chrome durchgezogen */
      .dash {
        width: 18px;
        height: 2px;
        background: repeating-linear-gradient(
          90deg,
          var(--voltgate-color-pv) 0 4px,
          transparent 4px 7px
        );
      }
      .solid {
        width: 18px;
        border-top: 2.5px solid var(--voltgate-color-pv);
      }
      .missing {
        display: flex;
        align-items: flex-start;
        gap: 6px;
        margin: 8px 0 0;
        color: var(--voltgate-color-warning);
        font-size: var(--voltgate-font-size-hint);
        line-height: 1.4;
      }
      .missing voltgate-icon {
        flex: none;
        margin-top: 1px;
      }
      .missing button {
        padding: 0;
        border: 0;
        background: none;
        color: var(--voltgate-color-primary);
        font: inherit;
        cursor: pointer;
        white-space: nowrap;
      }
    `,
  ];
  declare ctx: ViewContext;
  /** Die Übersicht wird angeordnet: Zeitraum wählbar */
  declare arranging: boolean;
  /** Einstellungen des Benutzers, `{days: 2}` = heute und morgen */
  declare options: CardOptions;
  declare actual: Actual | null;
  /** Geräte der Anlage, `null` bis zur ersten Antwort */
  declare devices: DeviceInfo[] | null;
  /** Zeitpunkt unter dem Zeiger, `null` ohne */
  declare hover: number | null;
  private loadedAt = 0;
  private readonly entries = new LiveController<DatapointEntry[]>(this, {
    topic: "datapoints",
    filter: { capability: "forecast.pv@1" },
    ctx: () => this.ctx,
    reduce: mergeDatapoints,
  });
  private readonly site = new LiveController<SiteLive>(this, {
    topic: "site.live",
    ctx: () => this.ctx,
  });

  constructor() {
    super();
    this.arranging = false;
    this.options = {};
    this.actual = null;
    this.devices = null;
    this.hover = null;
  }

  /** Ist-Werte und Geräte beim ersten bekannten „jetzt“ laden, danach alle fünf Minuten der Anlagenzeit */
  protected override willUpdate(): void {
    const now = this.site.value?.ts;
    if (now === undefined || (this.loadedAt > 0 && now - this.loadedAt < RELOAD_MS)) return;
    this.loadedAt = now;
    void this.loadActual(now);
    void this.loadDevices();
  }

  override render() {
    const entries = this.entries.value ?? [];
    const slots = forecastOf(entries).slots;
    const coverage = coverageOf(this.devices ?? [], this.ctx.addon.id, entries);
    if (slots.length === 0 && coverage.missing === 0) return nothing;
    const days = cardDays(this.options);
    const forecast = slots.length > 0 ? this.renderForecast(slots, days) : null;
    return html`<voltgate-card fill heading=${this.ctx.t("forecast-solar.card.title")}>
      ${this.renderHead(days)} ${forecast?.chart ?? nothing} ${this.renderMissing(coverage)}
      ${forecast?.stats ?? nothing}
    </voltgate-card>`;
  }

  /** Diagramm mit Achse und die Leiste; dazwischen steht der Hinweis auf fehlende Flächen */
  private renderForecast(slots: ValueSlot[], days: 1 | 2) {
    const now = this.site.value?.ts ?? slots[0]?.start ?? 0;
    const values = this.values(slots, now);
    const stats = this.stats(values, days);
    const hovered = this.hoverStats(slots, now);
    return {
      chart: html`${this.renderChart(slots, now, days, values)} ${dayAxis(days)}`,
      stats: statStrip(hovered ? [...hovered, ...stats.slice(2)] : stats),
    };
  }

  /** Prognose und Ist zur Zeit unter dem Zeiger, z. B. „Morgen 14:00 Uhr“ mit 2,4 kW; `null` ohne */
  private hoverStats(slots: ValueSlot[], now: number): StatItem[] | null {
    const forecast = this.hover === null ? undefined : slotAt(slots, this.hover);
    if (!forecast) return null;
    const tz = this.ctx.timezone();
    const tomorrow = forecast.start >= dayRange(now, tz, 1).from;
    const time = timeOfDay(forecast.start, tz);
    const label = this.ctx.t(`forecast-solar.card.${tomorrow ? "atTomorrow" : "at"}`, { time });
    const actual = this.actual
      ? slotAt(actualSlots(this.actual.points), forecast.start)
      : undefined;
    return [
      { label, value: this.power(forecast.value), lead: true, testId: "forecast-today" },
      {
        ...this.stat("actualAt", actual ? this.power(actual.value) : "–"),
        testId: "forecast-actual",
      },
    ];
  }

  /** Hinweis auf Dachflächen ohne Prognose mit dem Weg zu den Geräten */
  private renderMissing(coverage: Coverage) {
    if (coverage.missing === 0) return nothing;
    const { t } = this.ctx;
    const text =
      coverage.missing === coverage.total
        ? t("forecast-solar.card.missingAll")
        : t("forecast-solar.card.missingSome", {
            missing: coverage.missing,
            total: coverage.total,
          });
    return html`<p class="missing" role="status" data-testid="forecast-missing">
      <voltgate-icon name="alert" size="14"></voltgate-icon>
      <span
        >${text} ${coverage.failed ? t("forecast-solar.card.failed") : nothing}
        <button type="button" @click=${() => this.ctx.navigate("/devices")}>
          ${t("forecast-solar.card.devices")}
        </button></span
      >
    </p>`;
  }

  /** Beim Anordnen der Zeitraum, sonst die Quelle */
  private renderHead(days: 1 | 2) {
    if (this.arranging) return daysSwitch(days, (next) => this.choose(next));
    return html`<a
      slot="actions"
      href=${SOURCE_URL}
      title=${SOURCE_TITLE}
      target="_blank"
      rel="noopener"
      >Forecast.Solar</a
    >`;
  }

  private values(slots: ValueSlot[], now: number): DayValues {
    const tz = this.ctx.timezone();
    const actual = this.todayActual(now);
    const percent = actual === null ? null : deviation(actual, forecastUntil(slots, now, tz));
    return {
      today: todayTotal(slots, now, tz),
      tomorrow: tomorrowTotal(slots, now, tz),
      actual,
      percent,
    };
  }

  private renderChart(slots: ValueSlot[], now: number, days: 1 | 2, values: DayValues) {
    const tz = this.ctx.timezone();
    const { from } = dayRange(now, tz);
    const second = dayRange(now, tz, 1);
    const actual = this.actual?.from === from ? actualSlots(this.actual.points) : [];
    return html`${this.renderLegend()}
      <div class="day-plot">
        <forecast-solar-pv-chart
          .forecast=${slots}
          .actual=${actual}
          from=${from}
          to=${days === 2 ? second.to : second.from}
          now=${now}
          split=${days === 2 ? second.from : 0}
          label=${this.chartLabel(values, days)}
          @forecast-solar-hover=${(event: HoverEvent) => (this.hover = event.detail.ts)}
        ></forecast-solar-pv-chart>
      </div>`;
  }

  private renderLegend() {
    const { t } = this.ctx;
    return dayLegend(
      html`<span><i class="dash"></i>${t("forecast-solar.card.forecast")}</span>
        <span><i class="solid"></i>${t("forecast-solar.card.actual")}</span>`,
    );
  }

  private chartLabel(values: DayValues, days: 1 | 2): string {
    const { t } = this.ctx;
    const forecast = this.kwh(values.today);
    if (days === 2) {
      return t("forecast-solar.card.chartTwoDays", {
        forecast,
        tomorrow: this.kwh(values.tomorrow),
      });
    }
    if (values.actual === null) return t("forecast-solar.card.chart", { forecast });
    return t("forecast-solar.card.chartActual", { forecast, actual: this.kwh(values.actual, 1) });
  }

  /** Leiste: heute, bisher, dann Abweichung und morgen bzw. morgen und zusammen */
  private stats(values: DayValues, days: 1 | 2): StatItem[] {
    const actual = values.actual === null ? "–" : `${this.kwh(values.actual, 1)} kWh`;
    const percent = values.percent === null ? "–" : this.percent(values.percent);
    const tomorrow = this.stat("tomorrow", `${this.kwh(values.tomorrow)} kWh`);
    const first = [
      { ...this.stat("today", `${this.kwh(values.today)} kWh`), lead: true },
      this.stat("actual", actual),
    ];
    if (days === 2) {
      return [
        ...first,
        tomorrow,
        this.stat("total", `${this.kwh(values.today + values.tomorrow)} kWh`),
      ];
    }
    return [...first, this.stat("deviation", percent), tomorrow];
  }

  private stat(key: string, value: string): StatItem {
    return {
      label: this.ctx.t(`forecast-solar.card.stat.${key}`),
      value,
      testId: `forecast-${key}`,
    };
  }

  /** Neue Einstellungen an die Übersicht; sie speichert und setzt `options` */
  private choose(days: 1 | 2): void {
    const detail: CardOptionsDetail = { options: { ...this.options, days } };
    this.dispatchEvent(
      new CustomEvent(CARD_OPTIONS_EVENT, { detail, bubbles: true, composed: true }),
    );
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

  /** Ohne Geräteliste entfällt nur der Hinweis auf fehlende Flächen */
  private async loadDevices(): Promise<void> {
    try {
      this.devices = (await this.ctx.api<DeviceList>("/api/v1/devices")).devices;
    } catch {
      // Bewusst still wie bei der Historie: Die Karte zeigt die Prognose weiter, nur ohne Hinweis
      this.devices = null;
    }
  }

  /** kWh mit höchstens `digits` Nachkommastellen; ab 10 kWh ganze Zahlen, wenn `digits` fehlt */
  private kwh(wh: number, digits?: number): string {
    const max = digits ?? (wh >= 10_000 ? 0 : 1);
    return (wh / 1000).toLocaleString(this.ctx.locale(), { maximumFractionDigits: max });
  }

  /** Leistung: unter 1 kW in W, sonst kW mit einer Nachkommastelle */
  private power(watts: number): string {
    const locale = this.ctx.locale();
    if (watts < 1000) return `${Math.round(watts).toLocaleString(locale)} W`;
    return `${(watts / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })} kW`;
  }

  private percent(value: number): string {
    const format = { style: "percent", signDisplay: "exceptZero" } as const;
    return new Intl.NumberFormat(this.ctx.locale(), format).format(value / 100);
  }
}

customElements.define("forecast-solar-card", ForecastSolarCard);
