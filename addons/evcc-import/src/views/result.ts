// Vorschau (Zeitraum, je Messreihe Viertelstunden, Tage, Energie; Sitzungen) und Bericht nach dem Import
import type { ViewContext } from "@voltgate/sdk/view";
import { html, LitElement, nothing } from "lit";
import type { ConsumerNode } from "../mapping.js";
import type { Preview, PreviewRow, Report } from "../types.js";
import { dateText, numberText, seriesText } from "./format.js";
import { importStyles } from "./styles.js";

export class PreviewTable extends LitElement {
  static override properties = {
    ctx: { attribute: false },
    preview: { attribute: false },
    nodes: { attribute: false },
  };
  static override styles = importStyles;
  declare ctx: ViewContext;
  declare preview: Preview;
  declare nodes: ConsumerNode[];

  override render() {
    const t = this.ctx.t;
    const { preview } = this;
    if (preview.rows.length === 0 && preview.sessions.count === 0)
      return html`<p>${t("evcc-import.preview.empty")}</p>`;
    const range = { from: dateText(this.ctx, preview.from), to: dateText(this.ctx, preview.to) };
    return html`<p>${t("evcc-import.preview.range", range)}</p>
      ${preview.rows.length > 0 ? this.renderTable(preview.rows) : nothing}
      <p data-testid="preview-sessions">${this.sessionsText()}</p>
      <p class="hint">${t("evcc-import.preview.note")}</p>`;
  }

  private renderTable(rows: PreviewRow[]) {
    const t = (key: string) => this.ctx.t(`evcc-import.preview.${key}`);
    return html`<div class="table">
      <table>
        <thead>
          <tr>
            <th>${t("series")}</th>
            <th class="num">${t("slots")}</th>
            <th class="num">${t("days")}</th>
            <th class="num">${t("energy")}</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((row) => this.renderRow(row))}
        </tbody>
      </table>
    </div>`;
  }

  private renderRow(row: PreviewRow) {
    const n = (value: number, digits?: number) => numberText(this.ctx, value, digits);
    const energy =
      row.exportKwh > 0 ? `+${n(row.importKwh)} / −${n(row.exportKwh)}` : n(row.importKwh);
    return html`<tr data-testid="preview-row">
      <td>${seriesText(this.ctx, row.key, this.nodes)}</td>
      <td class="num">${n(row.slots, 0)}</td>
      <td class="num">${n(row.days, 0)}</td>
      <td class="num">${energy}</td>
    </tr>`;
  }

  private sessionsText(): string {
    const { count, energyKwh } = this.preview.sessions;
    const energy = numberText(this.ctx, energyKwh);
    return this.ctx.t("evcc-import.preview.sessions", { count, energy });
  }
}

export class ImportReport extends LitElement {
  static override properties = { ctx: { attribute: false }, report: { attribute: false } };
  static override styles = importStyles;
  declare ctx: ViewContext;
  declare report: Report;

  override render() {
    const t = this.ctx.t;
    const { quarters, days, sessions, finishedAt } = this.report;
    const time = new Intl.DateTimeFormat(this.ctx.locale(), {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(finishedAt));
    return html`<ul class="report" data-testid="import-report">
        <li>${t("evcc-import.report.quarters", { ...quarters })}</li>
        <li>${t("evcc-import.report.days", { ...days })}</li>
        <li>${t("evcc-import.report.sessions", { ...sessions })}</li>
        ${sessions.running ? html`<li>${t("evcc-import.report.running", { count: sessions.running })}</li>` : nothing}
      </ul>
      <p class="hint">${t("evcc-import.report.finished", { time })}</p>
      <voltgate-button @click=${() => this.ctx.navigate("/history")}>
        ${t("evcc-import.report.history")}
      </voltgate-button>`;
  }
}

customElements.define("evcc-import-preview", PreviewTable);
customElements.define("evcc-import-report", ImportReport);
