// Schritte 5 und 6: evcc sichern und stoppen, dann den Schattenbetrieb beenden. Erst die Bestätigung
// gibt das Umstellen frei, damit nie zwei Systeme dieselben Geräte steuern (→ ADR-015, ADR-018).
import { html, nothing, type PropertyDeclarations } from "lit";
import { live } from "lit/directives/live.js";
import { commandsFor, type EvccCommands } from "../commands.js";
import { COMPARE_DAYS } from "../steps.js";
import { INSTALLS } from "../types.js";
import "./command.js";
import { momentText } from "./format.js";
import { StepElement } from "./step-element.js";

/** Nach dem Umstellen weiter mit „24 Stunden beobachten“ */
const NEXT_STEP = 8;
const STOP_STEP = 5;

export class SwitchStep extends StepElement {
  static override properties: PropertyDeclarations = { asking: { state: true } };
  /** Rückfrage offen */
  declare asking: boolean;

  constructor() {
    super();
    this.asking = false;
  }

  override render() {
    return html`<div class="step">
      ${this.step === STOP_STEP ? this.renderStop() : this.renderLive()}
    </div>`;
  }

  private renderStop() {
    const commands = commandsFor(this.facts.progress.install);
    return html`${this.renderInstall()}
      <p>${this.t("stop.database")}</p>
      ${commands ? this.renderCommands(commands) : this.renderHomeAssistant()}
      <p class="hint">${this.t("stop.where")}</p>
      ${this.renderNote(this.t("stop.nobody"))} ${this.renderError()} ${this.renderConfirm()}`;
  }

  private renderInstall() {
    const label = this.t("install.label");
    const options = INSTALLS.map((value) => ({ value, label: this.t(`install.${value}`) }));
    return html`<div class="block">
      <span class="hint">${label}</span>
      <div>
        <voltgate-mode-switch
          label=${label}
          .options=${options}
          .value=${live(this.facts.progress.install)}
          ?disabled=${this.busy}
          @voltgate-change=${(e: CustomEvent<{ value: string }>) => this.setInstall(e.detail.value)}
        ></voltgate-mode-switch>
      </div>
    </div>`;
  }

  private renderCommands({ backup, stop, stopAddons }: EvccCommands) {
    const docker = this.facts.progress.install === "docker";
    return html`${this.renderCommand(this.t("stop.backup"), backup)}
    ${this.renderCommand(this.t("stop.stop"), stop)}
    ${stopAddons ? this.renderCommand(this.t("stop.stopAddons"), stopAddons) : nothing}
    ${docker ? html`<p class="hint">${this.t("stop.container")}</p>` : nothing}`;
  }

  private renderHomeAssistant() {
    return html`<ol class="steps">
      ${["backup", "stop", "boot"].map((key) => html`<li>${this.t(`stop.ha.${key}`)}</li>`)}
    </ol>`;
  }

  /** Nach dem Umstellen lässt sich die Bestätigung nachholen, aber nicht mehr zurücknehmen */
  private renderConfirm() {
    const confirmed = this.facts.progress.confirmed.stopped !== undefined;
    return html`<voltgate-checkbox
      data-testid="confirm-stopped"
      .checked=${live(confirmed)}
      ?disabled=${this.busy || (confirmed && !this.facts.shadow.dryRun)}
      @voltgate-change=${(e: CustomEvent<{ checked: boolean }>) =>
        this.confirmStep("stopped", e.detail.checked)}
      >${this.t("stop.confirm")}</voltgate-checkbox
    >`;
  }

  private setInstall(install: string): Promise<void> {
    return this.run(async () => {
      await this.ctx.api("progress", { method: "PUT", body: { install } });
      this.emit("facts-changed");
    });
  }

  private renderLive() {
    const { shadow, progress } = this.facts;
    if (!shadow.dryRun) return this.renderRunning(shadow.endedAt);
    const stopped = progress.confirmed.stopped !== undefined;
    const days = { days: shadow.days, total: COMPARE_DAYS };
    return html`<p>${this.t("live.text")}</p>
      ${stopped ? nothing : this.renderLocked()}
      ${shadow.days < COMPARE_DAYS ? this.renderNote(this.t("live.early", days)) : nothing}
      ${this.renderError()}
      <div class="actions">
        ${this.renderButton("live.button", () => (this.asking = true), {
          ...{ variant: "primary", disabled: !stopped, testid: "end-shadow" },
        })}
      </div>
      ${this.renderDialog()}`;
  }

  private renderRunning(endedAt: number | null) {
    const text =
      endedAt === null
        ? this.t("live.running")
        : this.t("live.since", { time: momentText(this.ctx, endedAt) });
    return html`<ul class="checks">
      ${this.renderCheck(true, text)}
    </ul>`;
  }

  private renderLocked() {
    return html`${this.renderNote(this.t("live.locked"), "warning")}
      <div class="actions">
        ${this.renderButton("live.toStop", () => this.emit("step-select", STOP_STEP))}
      </div>`;
  }

  private renderDialog() {
    return html`<voltgate-dialog
      heading=${this.t("live.ask")}
      width="460"
      ?open=${this.asking}
      @voltgate-close=${this.closeDialog}
    >
      <p>${this.t("live.askText")}</p>
      <voltgate-button slot="actions" data-testid="cancel-live" @click=${this.closeDialog}
        >${this.t("live.cancel")}</voltgate-button
      >
      ${this.renderConfirmLive()}
    </voltgate-dialog>`;
  }

  private renderConfirmLive() {
    return html`<voltgate-button
      slot="actions"
      variant="primary"
      data-testid="confirm-live"
      ?disabled=${this.busy}
      @click=${() => this.endShadow()}
      >${this.t("live.button")}</voltgate-button
    >`;
  }

  private readonly closeDialog = (): void => {
    this.asking = false;
  };

  private endShadow(): Promise<void> {
    this.asking = false;
    return this.run(async () => {
      await this.ctx.api("/api/v1/control/settings", { method: "PUT", body: { dryRun: false } });
      this.emit("facts-changed");
      this.emit("step-select", NEXT_STEP);
    });
  }
}

customElements.define("evcc-import-switch", SwitchStep);
