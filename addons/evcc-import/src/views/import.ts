// Seite „Umstieg von evcc“: Rahmen des Leitfadens. Lädt den Stand, öffnet den ersten offenen Pflichtschritt
// und zeigt Liste, Inhalt, Warnung und Rückweg; der Inhalt je Gruppe steht in eigenen Elementen.
import type { ControlSummary } from "@voltgate/sdk/schema";
import { apiErrorText, type ViewContext } from "@voltgate/sdk/view";
import { html, LitElement, nothing } from "lit";
import {
  controllerOf,
  currentStep,
  needsStopWarning,
  staleConfirmations,
  STEP_COUNT,
  stepsOf,
  type Facts,
  type StepView,
} from "../steps.js";
import type { ImportState, ProgressInfo } from "../types.js";
import { loadFacts, type CoreFacts } from "./facts.js";
import "./import-step.js";
import { pageStyles } from "./page-styles.js";
import "./step-compare.js";
import "./step-finish.js";
import "./step-list.js";
import "./step-prepare.js";
import "./step-switch.js";
import { importStyles } from "./styles.js";
import "./way-back.js";

const HISTORY_STEP = 4;
const STOP_STEP = 5;
const PILL = { evcc: "info", nobody: "warning", voltgate: "success" } as const;

export class ImportPage extends LitElement {
  static override properties = {
    ctx: { attribute: false },
    core: { state: true },
    importedAt: { state: true },
    selected: { state: true },
    listOpen: { state: true },
    back: { state: true },
    error: { state: true },
  };
  static override styles = [importStyles, pageStyles];
  declare ctx: ViewContext;
  /** Stand aus dem Core; `null`, bis er geladen ist */
  declare core: CoreFacts | null;
  declare importedAt: number | null;
  declare selected: number;
  /** Unter 900 px: Liste statt Balken */
  declare listOpen: boolean;
  /** Rückweg statt eines Schritts */
  declare back: boolean;
  declare error: string;
  private offs: (() => void)[] = [];
  private offControl: (() => void) | undefined;
  private dryRun: boolean | undefined;
  private loads = 0;

  constructor() {
    super();
    this.core = null;
    this.importedAt = null;
    this.selected = 0;
    this.listOpen = false;
    this.back = false;
    this.error = "";
  }

  private get admin(): boolean {
    return this.ctx.session().scope === "admin";
  }

  override connectedCallback(): void {
    super.connectedCallback();
    // Sprache, Hell/Dunkel und Anmeldung
    this.offs = [this.ctx.onEnvChange(() => this.begin())];
    this.begin();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    for (const off of [...this.offs, this.offControl]) off?.();
    this.offs = [];
    this.offControl = undefined;
  }

  /** Ohne Admin-Rechte keine Anfrage: Alle Angaben brauchen sie */
  private begin(): void {
    this.requestUpdate();
    if (!this.admin || this.offControl) return;
    this.offControl = this.ctx.subscribe("control", undefined, (payload) =>
      this.onControl(payload as ControlSummary | null),
    );
    void this.load();
  }

  /** Schattenbetrieb woanders umgeschaltet: neu laden */
  private onControl(summary: ControlSummary | null): void {
    if (!summary) return;
    const changed = this.dryRun !== undefined && this.dryRun !== summary.dryRun;
    this.dryRun = summary.dryRun;
    if (changed) void this.load();
  }

  /** Grenze für Fehler beim Laden; nur die letzte von mehreren Anfragen zählt */
  private async load(): Promise<void> {
    const load = ++this.loads;
    try {
      const core = await this.fresh(await loadFacts(this.ctx));
      if (load !== this.loads) return;
      this.core = core;
      this.error = "";
      this.selected ||= currentStep(stepsOf(this.factsOf(core)));
    } catch (err) {
      if (load === this.loads) this.error = apiErrorText(this.ctx.t, err);
    }
  }

  /** Bestätigungen aus einem früheren Versuch zurücksetzen */
  private async fresh(core: CoreFacts): Promise<CoreFacts> {
    const steps = staleConfirmations(this.factsOf(core));
    if (steps.length === 0) return core;
    const init = { method: "POST", body: { steps } } as const;
    const { now, ...progress } = await this.ctx.api<ProgressInfo>("progress/reset", init);
    return { ...core, progress, now };
  }

  private factsOf(core: CoreFacts): Facts {
    return { ...core, importedAt: this.importedAt };
  }

  override render() {
    const t = this.ctx.t;
    return html`<voltgate-page-header
        heading=${t("evcc-import.nav")}
        subtitle=${t("evcc-import.subtitle")}
        theme=${this.ctx.theme()}
        >${this.core && this.admin ? this.renderPill(this.factsOf(this.core)) : nothing}
      </voltgate-page-header>
      ${this.admin ? this.renderPage() : this.renderNoAdmin()}`;
  }

  private renderPill(facts: Facts) {
    const who = controllerOf(facts);
    return html`<voltgate-badge slot="actions" variant=${PILL[who]} data-testid="controller"
      >${this.ctx.t(`evcc-import.controller.${who}`)}</voltgate-badge
    >`;
  }

  private renderNoAdmin() {
    return html`<voltgate-banner data-testid="no-admin">
      <voltgate-icon slot="icon" name="lock" size="18"></voltgate-icon>
      ${this.ctx.t("evcc-import.noAdmin")}
    </voltgate-banner>`;
  }

  private renderPage() {
    if (this.core) return this.renderGuide(this.factsOf(this.core));
    return this.error ? this.renderLoadError() : nothing;
  }

  private renderLoadError() {
    return html`<voltgate-banner variant="danger" role="alert" data-testid="load-error">
      <voltgate-icon slot="icon" name="alert" size="18"></voltgate-icon>${this.error}
      <voltgate-button slot="actions" @click=${() => this.load()}
        >${this.ctx.t("evcc-import.reload")}</voltgate-button
      >
    </voltgate-banner>`;
  }

  private renderGuide(facts: Facts) {
    const steps = stepsOf(facts);
    return html`<div
      class="guide"
      ?data-list=${this.listOpen}
      @step-select=${this.onSelect}
      @way-back=${this.onBack}
      @facts-changed=${() => this.load()}
    >
      ${this.renderProgress(steps)} ${this.renderList(steps)}
      <div class="main">
        ${this.error ? this.renderLoadError() : nothing}
        ${needsStopWarning(facts) ? this.renderWarning() : nothing}
        <voltgate-card>${this.renderContent(facts, steps)}</voltgate-card>
      </div>
    </div>`;
  }

  private renderList(steps: StepView[]) {
    return html`<voltgate-card class="list">
      <evcc-import-steps
        .ctx=${this.ctx}
        .steps=${steps}
        .selected=${this.back ? 0 : this.selected}
      ></evcc-import-steps>
    </voltgate-card>`;
  }

  /** Nur unter 900 px sichtbar */
  private renderProgress(steps: StepView[]) {
    const t = this.ctx.t;
    return html`<div class="progress">
      <div>
        <strong data-testid="position">${this.positionText()}</strong>
        <voltgate-button
          variant="link"
          data-testid="toggle-list"
          @click=${() => (this.listOpen = !this.listOpen)}
          >${t(this.listOpen ? "evcc-import.list.close" : "evcc-import.list.open")}</voltgate-button
        >
      </div>
      <div class="bar" aria-hidden="true">
        ${steps.map(
          ({ n, state }) =>
            html`<i data-state=${state} ?data-current=${n === this.selected && !this.back}></i>`,
        )}
      </div>
    </div>`;
  }

  private positionText(): string {
    return this.ctx.t("evcc-import.position", { n: this.selected, total: STEP_COUNT });
  }

  private renderWarning() {
    const t = this.ctx.t;
    return html`<voltgate-banner variant="warning" data-testid="stop-warning">
      <voltgate-icon slot="icon" name="alert" size="18"></voltgate-icon>
      ${t("evcc-import.warning.text")}
      <voltgate-button slot="actions" @click=${() => this.select(STOP_STEP)}
        >${t("evcc-import.warning.button")}</voltgate-button
      >
    </voltgate-banner>`;
  }

  /** Der Import bleibt immer eingehängt, damit ein Schrittwechsel ihn nicht abbricht */
  private renderContent(facts: Facts, steps: StepView[]) {
    const history = !this.back && this.selected === HISTORY_STEP;
    return html`${this.back ? this.renderBackHead() : this.renderStepHead(steps)}
      <evcc-import-history
        .ctx=${this.ctx}
        ?hidden=${!history}
        @history-state=${this.onHistory}
      ></evcc-import-history>
      ${history ? nothing : this.renderStep(facts)}
      <div class="foot">${this.back ? this.renderBackFoot() : this.renderStepFoot()}</div>`;
  }

  private renderStepHead(steps: StepView[]) {
    const group = steps[this.selected - 1]?.group ?? "prepare";
    return html`<div class="head">
      <span class="hint">${this.ctx.t(`evcc-import.group.${group}`)} · ${this.positionText()}</span>
      <h2 tabindex="-1" data-testid="step-title">
        ${this.ctx.t(`evcc-import.step.${this.selected}`)}
      </h2>
    </div>`;
  }

  private renderBackHead() {
    return html`<div class="head">
      <h2 tabindex="-1" data-testid="step-title">${this.ctx.t("evcc-import.back.title")}</h2>
    </div>`;
  }

  private renderStep(facts: Facts) {
    const { ctx, selected: step } = this;
    if (this.back) return html`<evcc-import-back .ctx=${ctx} .facts=${facts}></evcc-import-back>`;
    if (step <= 2)
      return html`<evcc-import-prepare .ctx=${ctx} .facts=${facts} .step=${step}>
      </evcc-import-prepare>`;
    if (step === 3)
      return html`<evcc-import-compare .ctx=${ctx} .facts=${facts}></evcc-import-compare>`;
    if (step <= 6)
      return html`<evcc-import-switch .ctx=${ctx} .facts=${facts} .step=${step}>
      </evcc-import-switch>`;
    return html`<evcc-import-finish .ctx=${ctx} .facts=${facts} .step=${step}>
    </evcc-import-finish>`;
  }

  private renderStepFoot() {
    const t = this.ctx.t;
    const { selected } = this;
    return html`<voltgate-button
        data-testid="previous"
        ?disabled=${selected <= 1}
        @click=${() => this.select(selected - 1)}
        >${t("evcc-import.previous")}</voltgate-button
      >
      <voltgate-button
        data-testid="next"
        ?disabled=${selected >= STEP_COUNT}
        @click=${() => this.select(selected + 1)}
        >${t("evcc-import.next")}</voltgate-button
      >`;
  }

  private renderBackFoot() {
    return html`<voltgate-button data-testid="leave-back" @click=${this.leaveBack}
      >${this.ctx.t("evcc-import.back.leave")}</voltgate-button
    >`;
  }

  private select(step: number): void {
    this.selected = Math.min(STEP_COUNT, Math.max(1, step));
    this.show(false);
  }

  /** Neuer Inhalt: Liste schließen und die Überschrift fokussieren (sie rückt damit ins Bild) */
  private show(back: boolean): void {
    this.back = back;
    this.listOpen = false;
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLElement>('[data-testid="step-title"]')?.focus(),
    );
  }

  private readonly onSelect = (event: CustomEvent<number>): void => this.select(event.detail);

  private readonly onBack = (): void => this.show(true);

  /** Nach dem Rückweg beginnt der Umstieg wieder beim ersten offenen Schritt */
  private readonly leaveBack = (): void => {
    if (this.core) this.select(currentStep(stepsOf(this.factsOf(this.core))));
  };

  private readonly onHistory = (event: CustomEvent<ImportState>): void => {
    this.importedAt = event.detail.importedAt;
  };
}

customElements.define("evcc-import-page", ImportPage);
