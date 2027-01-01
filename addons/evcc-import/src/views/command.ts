// Befehl zum Kopieren: ein Klick markiert ihn ganz; „Kopieren“ nur, wo der Browser die Zwischenablage
// erlaubt (https oder localhost), denn voltgate läuft meist über http
import type { ViewContext } from "@voltgate/sdk/view";
import { css, html, LitElement, nothing, type PropertyValues } from "lit";

export class CommandLine extends LitElement {
  static override properties = {
    ctx: { attribute: false },
    label: { type: String },
    command: { type: String },
    result: { state: true },
  };
  static override styles = css`
    :host {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--voltgate-space-2);
    }
    .line {
      display: flex;
      align-items: center;
      gap: var(--voltgate-space-2);
      min-height: 36px;
      padding: var(--voltgate-space-1) var(--voltgate-space-1) var(--voltgate-space-1)
        var(--voltgate-space-3);
      border-radius: var(--voltgate-radius-control);
      background: var(--voltgate-color-neutral-subtle);
    }
    code {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
      font-family: var(--voltgate-font-family-mono);
      font-size: var(--voltgate-font-size-label);
      user-select: all;
    }
  `;
  declare ctx: ViewContext;
  /** Wozu der Befehl dient */
  declare label: string;
  declare command: string;
  declare result: "copied" | "failed" | null;

  constructor() {
    super();
    this.label = "";
    this.command = "";
    this.result = null;
  }

  /** Ein anderer Befehl (andere Installation) ist noch nicht kopiert */
  protected override willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("command")) this.result = null;
  }

  override render() {
    return html`<strong>${this.label}</strong>
      <div class="line">
        <code data-testid="command" tabindex="0">${this.command}</code>${this.renderCopy()}
      </div>`;
  }

  private renderCopy() {
    if (!window.isSecureContext || !navigator.clipboard) return nothing;
    return html`<voltgate-button size="sm" variant="link" @click=${this.copy}
      ><span role="status">${this.ctx.t(`evcc-import.copy.${this.result ?? "button"}`)}</span>
    </voltgate-button>`;
  }

  private readonly copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(this.command);
      this.result = "copied";
    } catch {
      // Ohne Berechtigung des Browsers bleibt das Markieren; der Text sagt es
      this.result = "failed";
    }
  };
}

customElements.define("evcc-import-command", CommandLine);
