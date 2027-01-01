// Schritt 3: Entscheidungen im Schattenbetrieb mit evcc vergleichen
import type { LogLevelBody } from "@voltgate/sdk/schema";
import { html, nothing } from "lit";
import { COMPARE_DAYS } from "../steps.js";
import { dayText } from "./format.js";
import { StepElement } from "./step-element.js";

const POINTS = ["charger", "plugs", "battery"];

export class CompareStep extends StepElement {
  override render() {
    return html`<div class="step">
      ${this.facts.shadow.dryRun ? this.renderDays() : html`<p>${this.t("compare.over")}</p>`}
      <p>${this.t("compare.text")}</p>
      <ul>
        ${POINTS.map((point) => html`<li>${this.t(`compare.${point}`)}</li>`)}
      </ul>
      ${this.renderError()}
      <div class="actions">
        ${this.renderButton("compare.open", () => this.ctx.navigate("/settings/decisions"), {
          variant: "primary",
        })}
        ${this.renderLog()}
      </div>
    </div>`;
  }

  private renderDays() {
    const { days, since } = this.facts.shadow;
    const text = this.t("compare.days", { days, total: COMPARE_DAYS });
    const bars = Array.from({ length: COMPARE_DAYS }, (_, day) => (day < days ? "full" : ""));
    return html`<div class="block">
      <div class="between">
        <strong data-testid="days">${text}</strong>
        ${
          since === null
            ? nothing
            : html`<span class="hint"
                >${this.t("compare.since", { date: dayText(this.ctx, since) })}</span
              >`
        }
      </div>
      <div class="days" role="img" aria-label=${text}>
        ${bars.map((name) => html`<i class=${name}></i>`)}
      </div>
    </div>`;
  }

  /** Läuft das ausführliche Log schon, steht statt des Knopfs sein Ende da */
  private renderLog() {
    const { level, until } = this.facts.logLevel;
    if (level !== "debug") return this.renderButton("compare.log", () => this.startLog());
    const text =
      until === null
        ? this.t("compare.logOn")
        : this.t("compare.logUntil", { date: dayText(this.ctx, until) });
    return html`<span class="hint" data-testid="log-state">${text}</span>`;
  }

  private startLog(): Promise<void> {
    const body: LogLevelBody = { level: "debug", duration: "7d" };
    return this.run(async () => {
      await this.ctx.api("/api/v1/system/log-level", { method: "PUT", body });
      this.emit("facts-changed");
    });
  }
}

customElements.define("evcc-import-compare", CompareStep);
