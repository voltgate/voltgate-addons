// Basis der Schritt-Inhalte: Stand, Aktionen mit Sperre und Fehlertext, Bausteine für Zeilen und Knöpfe.
// Ereignisse an die Seite: `facts-changed` (neu laden) und `step-select` mit der Nummer des Schritts.
import { apiErrorText, type ViewContext } from "@voltgate/sdk/view";
import { html, LitElement, nothing, type PropertyDeclarations } from "lit";
import type { Facts } from "../steps.js";
import type { Confirmation } from "../types.js";
import { guideStyles } from "./guide-styles.js";
import { importStyles } from "./styles.js";

interface ButtonOptions {
  variant?: "primary" | "secondary" | "link";
  disabled?: boolean;
  testid?: string;
}

export class StepElement extends LitElement {
  static override properties: PropertyDeclarations = {
    ctx: { attribute: false },
    facts: { attribute: false },
    step: { type: Number },
    busy: { state: true },
    error: { state: true },
  };
  static override styles = [importStyles, guideStyles];
  declare ctx: ViewContext;
  declare facts: Facts;
  declare step: number;
  declare busy: boolean;
  declare error: string;

  constructor() {
    super();
    this.step = 0;
    this.busy = false;
    this.error = "";
  }

  /** Text aus dem Namensraum des Addons */
  protected t(key: string, params?: Record<string, string | number>): string {
    return this.ctx.t(`evcc-import.${key}`, params);
  }

  protected emit(name: string, detail?: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
  }

  /** Aktion aus einem Bedienelement; ein zweiter Klick sendet nichts, solange sie läuft */
  protected async run(action: () => Promise<unknown>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    try {
      await action();
    } catch (err) {
      this.error = apiErrorText(this.ctx.t, err);
    } finally {
      this.busy = false;
    }
  }

  protected confirmStep(step: Confirmation, done = true): Promise<void> {
    return this.run(async () => {
      await this.ctx.api("progress", { method: "PUT", body: { step, done } });
      this.emit("facts-changed");
    });
  }

  protected renderError() {
    return this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing;
  }

  /** Zeile mit Haken bzw. Hinweis-Symbol */
  protected renderCheck(ok: boolean, text: string) {
    return html`<li class="check" data-ok=${ok ? "true" : "false"}>
      <voltgate-icon name=${ok ? "check" : "alert"} size="16"></voltgate-icon><span>${text}</span>
    </li>`;
  }

  protected renderNote(text: string, variant: "info" | "warning" = "info") {
    const icon = variant === "warning" ? "lock" : "info";
    return html`<voltgate-banner variant=${variant}>
      <voltgate-icon slot="icon" name=${icon} size="18"></voltgate-icon>${text}
    </voltgate-banner>`;
  }

  protected renderButton(key: string, onClick: () => unknown, options: ButtonOptions = {}) {
    return html`<voltgate-button
      variant=${options.variant ?? "secondary"}
      data-testid=${options.testid ?? nothing}
      ?disabled=${this.busy || options.disabled}
      @click=${onClick}
      >${this.t(key)}</voltgate-button
    >`;
  }

  protected renderLink(key: string, path: string) {
    return this.renderButton(key, () => this.ctx.navigate(path));
  }

  protected renderCommand(label: string, command: string) {
    return html`<evcc-import-command
      .ctx=${this.ctx}
      label=${label}
      command=${command}
    ></evcc-import-command>`;
  }
}
