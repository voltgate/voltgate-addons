// Schritte 7 bis 9: Port 80 übernehmen, 24 Stunden beobachten, evcc entfernen. Der Inhalt ist immer zu
// lesen, die Knöpfe sind im Schattenbetrieb gesperrt.
import { html, nothing } from "lit";
import { commandsFor, portLine, RESTART_COMMAND } from "../commands.js";
import { OBSERVE_MS, removableAt } from "../steps.js";
import "./command.js";
import { dayText } from "./format.js";
import { StepElement } from "./step-element.js";

const HOUR_MS = 3_600_000;
const CHECKS = ["sun", "battery", "price", "meter"];

export class FinishStep extends StepElement {
  override render() {
    const content = { 7: () => this.renderPort(), 8: () => this.renderObserve() }[this.step];
    return html`<div class="step">
      ${this.locked ? this.renderNote(this.t("finish.locked"), "warning") : nothing}
      ${content ? content() : this.renderRemove()} ${this.renderError()}
    </div>`;
  }

  private get locked(): boolean {
    return this.facts.shadow.dryRun;
  }

  private renderPort() {
    return html`<p>${this.t("port.text")}</p>
      ${this.renderCommand(this.t("port.config"), portLine(80))}
      ${this.renderCommand(this.t("port.restart"), RESTART_COMMAND)}
      <p class="hint">${this.t("port.address")}</p>
      ${this.facts.progress.confirmed.port ? this.renderDone("port.done") : this.renderPortActions()}`;
  }

  /** Überspringen heißt auch erledigt: Für die Regelung ist der Port egal */
  private renderPortActions() {
    const confirm = () => this.confirmStep("port");
    return html`<div class="actions">
      ${this.renderButton("port.finish", confirm, { disabled: this.locked })}
      ${this.renderButton("port.skip", confirm, { disabled: this.locked, variant: "link" })}
    </div>`;
  }

  private renderDone(key: string) {
    return html`<ul class="checks">
      ${this.renderCheck(true, this.t(key))}
    </ul>`;
  }

  private renderObserve() {
    const { notify, progress } = this.facts;
    return html`<p>${this.t("observe.text")}</p>
      <ul>
        ${CHECKS.map((key) => html`<li>${this.t(`observe.${key}`)}</li>`)}
      </ul>
      ${this.renderRemaining()} ${notify ? nothing : this.renderNote(this.t("observe.notify"))}
      ${progress.confirmed.observed ? this.renderDone("observe.done") : nothing}
      <div class="actions">
        ${progress.confirmed.observed ? nothing : this.renderObserved()}
        ${notify ? nothing : this.renderLink("observe.setupNotify", "/addons/marketplace")}
      </div>`;
  }

  private renderObserved() {
    return this.renderButton("observe.finish", () => this.confirmStep("observed"), {
      ...{ variant: "primary", disabled: this.locked },
    });
  }

  private renderRemaining() {
    const { shadow, now, progress } = this.facts;
    if (shadow.endedAt === null || progress.confirmed.observed) return nothing;
    // Stand und Uhr kommen aus zwei Anfragen, `now` kann darum knapp vor dem Umstellen liegen
    const left = Math.min(OBSERVE_MS, shadow.endedAt + OBSERVE_MS - now);
    const hours = Math.ceil(left / HOUR_MS);
    const text = hours > 0 ? this.t("observe.remaining", { hours }) : this.t("observe.over");
    return html`<p class="hint" data-testid="remaining">${text}</p>`;
  }

  private renderRemove() {
    const { progress, shadow } = this.facts;
    const at = removableAt(shadow.endedAt);
    const commands = commandsFor(progress.install);
    const text =
      at === null
        ? this.t("remove.text")
        : this.t("remove.textUntil", { date: dayText(this.ctx, at) });
    return html`<p data-testid="remove-text">${text}</p>
      ${
        commands
          ? this.renderCommand(this.t("remove.command"), commands.remove)
          : html`<p>${this.t("remove.ha")}</p>`
      }
      ${progress.confirmed.removed ? this.renderComplete() : this.renderRemoved()}`;
  }

  private renderRemoved() {
    return html`<div class="actions">
      ${this.renderButton("remove.finish", () => this.confirmStep("removed"), {
        disabled: this.locked,
      })}
    </div>`;
  }

  private renderComplete() {
    return html`<voltgate-banner data-testid="complete">
      <voltgate-icon slot="icon" name="check" size="18"></voltgate-icon>
      <strong>${this.t("remove.complete")}</strong> ${this.t("remove.uninstall")}
    </voltgate-banner>`;
  }
}

customElements.define("evcc-import-finish", FinishStep);
