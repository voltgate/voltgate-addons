// Liste der Schritte nach Gruppen mit Zustand und Kurzinfo, darunter Rückweg und ausführliche Anleitung.
// Ereignisse: `step-select` mit der Nummer, `way-back`.
import type { ViewContext } from "@voltgate/sdk/view";
import { css, html, LitElement, nothing } from "lit";
import type { Group, StepView } from "../steps.js";
import { infoText } from "./format.js";

/** Anleitung für den Umstieg von evcc in der Dokumentation von voltgate */
export const MIGRATION_GUIDE_URL =
  "https://github.com/voltgate/voltgate/blob/main/docs/migration-from-evcc.md";
const GROUPS: Group[] = ["prepare", "compare", "switch", "finish"];

export class StepList extends LitElement {
  static override properties = {
    ctx: { attribute: false },
    steps: { attribute: false },
    selected: { type: Number },
  };
  static override styles = css`
    :host {
      display: block;
    }
    h2 {
      margin: 0;
      padding: 12px 10px 4px;
      color: var(--voltgate-color-muted);
      font-size: var(--voltgate-font-size-hint);
      font-weight: var(--voltgate-font-weight-bold);
    }
    ol {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    button {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      min-height: 48px;
      padding: 6px 10px;
      border: 0;
      border-radius: var(--voltgate-radius-control);
      background: none;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
    }
    button[aria-current] {
      background: var(--voltgate-color-tint-primary);
    }
    button:focus-visible,
    a:focus-visible {
      outline: 3px solid var(--voltgate-color-focus-ring);
      outline-offset: 1px;
    }
    .num {
      display: inline-flex;
      box-sizing: border-box;
      flex: none;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      border: 1.5px solid var(--voltgate-color-checkbox-border);
      border-radius: var(--voltgate-radius-full);
      color: var(--voltgate-color-muted);
      font-size: var(--voltgate-font-size-hint);
      font-weight: var(--voltgate-font-weight-bold);
    }
    [data-state="done"] .num {
      border-color: var(--voltgate-color-success);
      background: var(--voltgate-color-success-subtle);
      color: var(--voltgate-color-success);
    }
    [data-state="locked"] .num {
      border-style: dashed;
    }
    button[aria-current]:not([data-state="done"]) .num {
      border: 1.5px solid var(--voltgate-color-primary);
      background: var(--voltgate-color-primary);
      color: var(--voltgate-color-on-primary);
    }
    .name {
      display: block;
      font-weight: var(--voltgate-font-weight-bold);
    }
    small {
      display: block;
      color: var(--voltgate-color-muted);
      font-size: var(--voltgate-font-size-hint);
    }
    .sr {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    footer {
      display: grid;
      justify-items: start;
      gap: var(--voltgate-space-1);
      margin-top: 10px;
      padding: 8px 4px 4px;
      border-top: 1px solid var(--voltgate-color-divider);
    }
    a {
      padding: 7px 6px;
      color: var(--voltgate-color-primary);
      font-size: var(--voltgate-font-size-control);
    }
  `;
  declare ctx: ViewContext;
  declare steps: StepView[];
  declare selected: number;

  constructor() {
    super();
    this.steps = [];
    this.selected = 0;
  }

  override render() {
    const t = this.ctx.t;
    return html`<nav aria-label=${t("evcc-import.list.label")}>
      ${GROUPS.map((group) => this.renderGroup(group))}
      <footer>
        <voltgate-button variant="link" icon="chev-l" data-testid="way-back" @click=${this.onBack}
          >${t("evcc-import.back.title")}</voltgate-button
        >
        <a href=${MIGRATION_GUIDE_URL} target="_blank" rel="noopener noreferrer" data-testid="guide"
          >${t("evcc-import.list.guide")}</a
        >
      </footer>
    </nav>`;
  }

  private renderGroup(group: Group) {
    const steps = this.steps.filter((step) => step.group === group);
    return html`<h2>${this.ctx.t(`evcc-import.group.${group}`)}</h2>
      <ol>
        ${steps.map((step) => html`<li>${this.renderStep(step)}</li>`)}
      </ol>`;
  }

  private renderStep(step: StepView) {
    const { n, state } = step;
    return html`<button
      type="button"
      data-state=${state}
      data-testid=${`step-${n}`}
      aria-current=${n === this.selected ? "step" : nothing}
      @click=${() => this.select(n)}
    >
      <span class="num" aria-hidden="true"
        >${state === "done" ? html`<voltgate-icon name="check" size="14"></voltgate-icon>` : n}</span
      >
      <span>
        <span class="name">${this.ctx.t(`evcc-import.step.${n}`)}</span>
        <small>${infoText(this.ctx, step.info)}</small>
        <span class="sr">${this.stateText(step)}</span>
      </span>
    </button>`;
  }

  /** Zustand für Screenreader, den sonst nur Farbe und Haken zeigen */
  private stateText({ state, optional }: StepView): string {
    const keys = [state, ...(optional && state !== "done" ? ["optional"] : [])];
    return keys.map((key) => this.ctx.t(`evcc-import.state.${key}`)).join(", ");
  }

  private select(n: number): void {
    this.dispatchEvent(
      new CustomEvent("step-select", { detail: n, bubbles: true, composed: true }),
    );
  }

  private readonly onBack = (): void => {
    this.dispatchEvent(new CustomEvent("way-back", { bubbles: true, composed: true }));
  };
}

customElements.define("evcc-import-steps", StepList);
