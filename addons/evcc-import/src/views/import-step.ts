// Ablauf des Imports: Anleitung zur Sicherung aus evcc, Upload, Zuordnung mit Vorschlägen, Vorschau,
// Import mit Fortschritt (Long-Poll auf `state?after=<version>`, ohne Timer) und Bericht. Meldet jeden
// neuen Zustand als `history-state` mit dem `ImportState`.
import type { ConsumerList } from "@voltgate/sdk/schema";
import { apiErrorText, LiveController, type ViewContext } from "@voltgate/sdk/view";
import { html, LitElement, nothing } from "lit";
import { suggestMapping, type ConsumerNode } from "../mapping.js";
import type { ImportState, Mapping, Preview, Report } from "../types.js";
import "./command.js";
import { numberText } from "./format.js";
import "./mapping-table.js";
import type { MappingChange } from "./mapping-table.js";
import "./result.js";
import { importStyles } from "./styles.js";

const SCP_COMMAND = "scp pi:/var/lib/evcc/evcc.db .";
/** Auch verschlüsselte Sicherungen sind wählbar, damit die Meldung dazu erscheint */
const ACCEPT = ".db,.age,application/vnd.sqlite3,application/x-sqlite3";
const MB = 1024 * 1024;

export class ImportHistory extends LitElement {
  static override properties = {
    ctx: { attribute: false },
    state: { state: true },
    mapping: { state: true },
    preview: { state: true },
    again: { state: true },
    busy: { state: true },
    error: { state: true },
  };
  static override styles = importStyles;
  declare ctx: ViewContext;
  declare state: ImportState | null;
  /** Eigene Auswahl; `null`: Vorschläge nach Namen */
  declare mapping: Mapping | null;
  declare preview: Preview | null;
  /** Nach einem Import wieder zum Upload („Erneut übernehmen“) */
  declare again: boolean;
  declare busy: boolean;
  declare error: string;
  private following = false;
  private readonly consumers = new LiveController<ConsumerList>(this, {
    topic: "consumers",
    ctx: () => this.ctx,
  });

  constructor() {
    super();
    this.state = null;
    this.mapping = null;
    this.preview = null;
    this.again = false;
    this.busy = false;
    this.error = "";
  }

  override connectedCallback(): void {
    super.connectedCallback();
    void this.guard(async () => {
      await this.load();
      await this.follow();
    });
  }

  private get nodes(): ConsumerNode[] {
    return (this.consumers.value?.consumers ?? []).map(({ id, name }) => ({ id, name }));
  }

  private get effectiveMapping(): Mapping {
    return this.mapping ?? suggestMapping(this.state?.sources ?? [], this.nodes);
  }

  override render() {
    return html`<div class="stack">
      ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
      ${this.state ? this.renderState(this.state) : nothing}
    </div>`;
  }

  /** Immer nur der Teil, der gerade dran ist */
  private renderState(state: ImportState) {
    if (state.phase === "importing") return this.renderProgress(state);
    if (state.report && !this.again) return this.renderReport(state.report);
    return html`${this.renderError(state)}
    ${state.sources.length > 0 ? this.renderMapping(state) : this.renderUpload()}`;
  }

  private renderError(state: ImportState) {
    if (!state.error) return nothing;
    return html`<p class="error" role="alert" data-testid="import-error">
      ${this.ctx.t(state.error.key, state.error.params)}
    </p>`;
  }

  private renderUpload() {
    const t = this.ctx.t;
    return html`<ol class="steps" data-testid="backup-guide">
        ${["open", "download", "upload"].map((s) => html`<li>${t(`evcc-import.backup.${s}`)}</li>`)}
      </ol>
      <div class="actions">${this.renderInput()}</div>
      <p class="hint">${t("evcc-import.backup.privacy")}</p>
      ${this.renderTerminal()}`;
  }

  /** Der Knopf öffnet die Dateiauswahl; das Feld selbst ist nur ausgeblendet */
  private renderInput() {
    const t = this.ctx.t;
    const text = t(this.busy ? "evcc-import.upload.running" : "evcc-import.upload.label");
    return html`<voltgate-button
        variant="primary"
        icon="upload"
        ?disabled=${this.busy}
        @click=${this.chooseFile}
        >${text}</voltgate-button
      >
      <input
        type="file"
        hidden
        aria-label=${t("evcc-import.upload.label")}
        accept=${ACCEPT}
        ?disabled=${this.busy}
        @change=${this.onFile}
      />`;
  }

  private renderTerminal() {
    const t = this.ctx.t;
    return html`<details data-testid="terminal">
      <summary>${t("evcc-import.terminal.title")}</summary>
      <p>${t("evcc-import.terminal.text")}</p>
      <evcc-import-command
        .ctx=${this.ctx}
        label=${t("evcc-import.terminal.command")}
        command=${SCP_COMMAND}
      ></evcc-import-command>
      <p class="hint">${t("evcc-import.terminal.hint")}</p>
    </details>`;
  }

  private renderFile(file: NonNullable<ImportState["file"]>) {
    const size = numberText(this.ctx, file.size / MB);
    const text = this.ctx.t("evcc-import.upload.file", { name: file.name, size });
    return html`<p class="hint" data-testid="uploaded-file">${text}</p>`;
  }

  private renderMapping(state: ImportState) {
    const t = this.ctx.t;
    return html`<h3>${t("evcc-import.mapping.title")}</h3>
      <p class="hint">${t("evcc-import.mapping.hint")}</p>
      <evcc-import-mapping
        .ctx=${this.ctx}
        .sources=${state.sources}
        .nodes=${this.nodes}
        .mapping=${this.effectiveMapping}
        ?disabled=${this.busy}
        @mapping-change=${this.onMappingChange}
      ></evcc-import-mapping>
      ${state.file ? this.renderFile(state.file) : nothing} ${this.renderActions()}
      ${this.preview ? this.renderPreview(this.preview) : nothing}`;
  }

  private renderActions() {
    return html`<div class="actions">
      ${this.renderAction("evcc-import.import.button", () => this.startImport(), "primary")}
      ${this.renderAction("evcc-import.preview.button", () => this.loadPreview())}
      ${this.renderAction("evcc-import.upload.discard", () => this.discard(), "link")}
    </div>`;
  }

  private renderAction(key: string, action: () => Promise<void>, variant = "secondary") {
    return html`<voltgate-button
      variant=${variant}
      ?disabled=${this.busy}
      @click=${() => this.run(action)}
      >${this.ctx.t(key)}</voltgate-button
    >`;
  }

  private renderPreview(preview: Preview) {
    return html`<section data-testid="preview">
      <h3>${this.ctx.t("evcc-import.preview.title")}</h3>
      <evcc-import-preview
        .ctx=${this.ctx}
        .preview=${preview}
        .nodes=${this.nodes}
      ></evcc-import-preview>
    </section>`;
  }

  private renderProgress(state: ImportState) {
    const { done, total } = state.progress ?? { done: 0, total: 0 };
    const text = this.ctx.t("evcc-import.import.running", {
      done: numberText(this.ctx, done, 0),
      total: numberText(this.ctx, total, 0),
    });
    return html`<div data-testid="import-progress">
      <p role="status">${text}</p>
      <progress aria-label=${text} max=${Math.max(total, 1)} value=${done}></progress>
    </div>`;
  }

  private renderReport(report: Report) {
    return html`<evcc-import-report .ctx=${this.ctx} .report=${report}></evcc-import-report>
      <div class="actions">
        <voltgate-button variant="link" @click=${() => (this.again = true)}
          >${this.ctx.t("evcc-import.report.again")}</voltgate-button
        >
      </div>`;
  }

  private readonly chooseFile = (): void => {
    if (!this.busy) this.renderRoot.querySelector<HTMLInputElement>('input[type="file"]')?.click();
  };

  private readonly onFile = (event: Event): void => {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) void this.run(() => this.upload(file));
  };

  private readonly onMappingChange = (event: CustomEvent<MappingChange>): void => {
    const { source, target } = event.detail;
    this.mapping = { ...this.effectiveMapping, [source]: target };
    this.preview = null;
  };

  /** Zustand holen; mit `after` wartet der Worker bis zu einer Änderung (höchstens 2 s) */
  private async load(after?: number): Promise<void> {
    const query = after === undefined ? "" : `?after=${after}`;
    this.apply(await this.ctx.api<ImportState>(`state${query}`));
  }

  /** Neue Quellen (andere Datei): Zuordnung wieder nach Vorschlägen, Vorschau verwerfen */
  private apply(next: ImportState): void {
    if (JSON.stringify(next.sources) !== JSON.stringify(this.state?.sources ?? [])) {
      this.mapping = null;
      this.preview = null;
    }
    this.state = next;
    this.dispatchEvent(new CustomEvent<ImportState>("history-state", { detail: next }));
  }

  /** Solange importiert wird, auf Änderungen warten */
  private async follow(): Promise<void> {
    if (this.following) return;
    this.following = true;
    try {
      while (this.isConnected && this.state?.phase === "importing")
        await this.load(this.state.version);
    } finally {
      this.following = false;
    }
  }

  /** Datei hochladen und warten, bis der Worker sie geprüft hat */
  private async upload(file: File): Promise<void> {
    const version = this.state?.version ?? -1;
    const path = `/api/v1/addons/${this.ctx.addon.id}/uploads?name=evcc.db`;
    await this.ctx.api(path, { method: "POST", upload: file });
    while (this.isConnected && (this.state?.version ?? -1) <= version) await this.load(version);
    this.again = false;
  }

  private async loadPreview(): Promise<void> {
    const body = { mapping: this.effectiveMapping };
    this.preview = await this.ctx.api<Preview>("preview", { method: "POST", body });
  }

  private async startImport(): Promise<void> {
    const body = { mapping: this.effectiveMapping };
    this.apply(await this.ctx.api<ImportState>("import", { method: "POST", body }));
    void this.guard(() => this.follow());
  }

  private async discard(): Promise<void> {
    this.apply(await this.ctx.api<ImportState>("file", { method: "DELETE" }));
  }

  /** Aktion aus einem Bedienelement: Schaltflächen sperren, Fehler anzeigen */
  private async run(action: () => Promise<void>): Promise<void> {
    this.busy = true;
    try {
      await this.guard(action);
    } finally {
      this.busy = false;
    }
  }

  /** Grenze für Fehler: als Text anzeigen */
  private async guard(action: () => Promise<void>): Promise<void> {
    this.error = "";
    try {
      await action();
    } catch (err) {
      this.error = apiErrorText(this.ctx.t, err);
    }
  }
}

customElements.define("evcc-import-history", ImportHistory);
