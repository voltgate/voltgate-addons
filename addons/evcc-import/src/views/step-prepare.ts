// Schritte 1 und 2: voltgate einrichten, Tibber Pulse auf die Bridge umstellen
import { html } from "lit";
import type { PulseFact } from "../steps.js";
import { StepElement } from "./step-element.js";

export class PrepareStep extends StepElement {
  override render() {
    return this.step === 1 ? this.renderSetup() : this.renderPulse();
  }

  private renderSetup() {
    return html`<div class="step">
      <ul class="checks" data-testid="setup">
        ${this.renderSetupLines()}
      </ul>
      <p class="hint">${this.t("setup.names")}</p>
      <p class="hint">${this.t("setup.domain")}</p>
      <div class="actions">
        ${this.renderLink("setup.openLocation", "/house/location")}
        ${this.renderLink("setup.addDevice", "/devices/new")}
        ${this.renderLink("setup.openStrategies", "/addons/strategies")}
        ${this.renderLink("setup.openSettings", "/settings")}
      </div>
    </div>`;
  }

  private renderSetupLines() {
    const { located, timezone, grid, consumers, strategies } = this.facts;
    const names = strategies.map((key) => this.ctx.t(key));
    return [
      this.renderCheck(
        located,
        this.t(located ? "setup.location" : "setup.noLocation", { timezone }),
      ),
      this.renderNames("grid", grid),
      this.renderNames("consumers", consumers),
      this.renderNames("strategies", names),
    ];
  }

  private renderNames(key: string, names: readonly string[]) {
    const value = names.length > 0 ? names.join(", ") : this.t(`setup.missing.${key}`);
    return this.renderCheck(names.length > 0, this.t(`setup.${key}`, { names: value }));
  }

  private renderPulse() {
    const { pulses } = this.facts;
    if (pulses.length === 0) return html`<div class="step"><p>${this.t("pulse.none")}</p></div>`;
    return html`<div class="step">
      <ul class="checks" data-testid="pulses">
        ${pulses.map((pulse) => this.renderCheck(pulse.connection === "bridge", this.pulseText(pulse)))}
      </ul>
      <p class="hint">${this.t("pulse.why")}</p>
      <div class="actions">
        ${pulses.filter((pulse) => pulse.connection !== "bridge").map((pulse) => this.renderOpen(pulse))}
      </div>
    </div>`;
  }

  private pulseText({ name, connection }: PulseFact): string {
    return this.t(`pulse.${connection ?? "unknown"}`, { name });
  }

  private renderOpen({ name, asset }: PulseFact) {
    const path = asset === null ? "/devices" : `/devices/${asset}`;
    return html`<voltgate-button @click=${() => this.ctx.navigate(path)}
      >${this.t("pulse.open", { name })}</voltgate-button
    >`;
  }
}

customElements.define("evcc-import-prepare", PrepareStep);
