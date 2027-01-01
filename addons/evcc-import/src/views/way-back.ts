// Rückweg zu evcc: erst voltgate in den Schattenbetrieb, dann evcc starten. Der Befehl erscheint erst,
// wenn voltgate nicht mehr schaltet und keine Bestätigung mehr gilt; sonst ließe sich der
// Schattenbetrieb beenden, während evcc wieder läuft.
import { html, nothing } from "lit";
import { commandsFor, portLine, RESTART_COMMAND } from "../commands.js";
import "./command.js";
import { StepElement } from "./step-element.js";

/** Auf diesem Port läuft voltgate neben evcc-addons */
const SHADOW_PORT = 8080;

export class WayBack extends StepElement {
  override render() {
    return html`<div class="step">
      <p>${this.t("back.text")}</p>
      ${this.renderShadow()} ${this.renderError()} ${this.safe ? this.renderStart() : nothing}
    </div>`;
  }

  private get confirmed(): boolean {
    return Object.keys(this.facts.progress.confirmed).length > 0;
  }

  /** voltgate schaltet nicht, und die Haken des vorigen Versuchs sind weg */
  private get safe(): boolean {
    return this.facts.shadow.dryRun && !this.confirmed;
  }

  private renderShadow() {
    const { dryRun } = this.facts.shadow;
    const key = dryRun && this.confirmed ? "back.resetButton" : "back.shadow";
    return html`<section class="block">
      <h3>${this.t("back.first")}</h3>
      ${dryRun ? this.renderRunning() : nothing}
      ${this.safe ? nothing : html`<p class="hint">${this.t("back.reset")}</p>`}
      <div class="actions">
        ${this.renderButton(key, () => this.goBack(), {
          ...{ disabled: this.safe, testid: "enable-shadow" },
        })}
      </div>
    </section>`;
  }

  private renderRunning() {
    return html`<ul class="checks">
      ${this.renderCheck(true, this.t("back.running"))}
    </ul>`;
  }

  private goBack(): Promise<void> {
    return this.run(async () => {
      const body = { dryRun: true };
      if (!this.facts.shadow.dryRun)
        await this.ctx.api("/api/v1/control/settings", { method: "PUT", body });
      try {
        await this.ctx.api("progress/reset", { method: "POST" });
      } finally {
        // Auch wenn das Zurücksetzen scheitert: Der Schattenbetrieb läuft schon
        this.emit("facts-changed");
      }
    });
  }

  private renderStart() {
    const commands = commandsFor(this.facts.progress.install);
    return html`<section class="block" data-testid="start-evcc">
        <h3>${this.t("back.second")}</h3>
        ${
          commands
            ? this.renderCommand(this.t("back.start"), commands.start)
            : html`<p>${this.t("back.ha")}</p>`
        }
        <p class="hint">${this.t("back.port")}</p>
      </section>
      ${commands?.startAddons ? this.renderAddons(commands.startAddons) : nothing}`;
  }

  /** evcc-addons braucht Port 80, darum gibt voltgate ihn zuerst frei */
  private renderAddons(startAddons: string) {
    return html`<section class="block" data-testid="start-addons">
      <h3>${this.t("back.third")}</h3>
      <p>${this.t("back.addons")}</p>
      ${this.renderCommand(this.t("port.config"), portLine(SHADOW_PORT))}
      ${this.renderCommand(this.t("port.restart"), RESTART_COMMAND)}
      ${this.renderCommand(this.t("back.startAddons"), startAddons)}
      <p class="hint">${this.t("back.address")}</p>
    </section>`;
  }
}

customElements.define("evcc-import-back", WayBack);
