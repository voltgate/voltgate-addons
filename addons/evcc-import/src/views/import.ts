// Seite „evcc-Import“: Link zur Checkliste für den Umstieg, Anleitung zum Kopieren der evcc.db, Upload,
// Zuordnung mit Vorschlägen, Vorschau, Import mit Fortschritt (Long-Poll auf `state?after=<version>`,
// ohne Timer) und Bericht
import type { ConsumerList } from "@voltgate/sdk/schema";
import { apiErrorText, LiveController, type ViewContext } from "@voltgate/sdk/view";
import { html, LitElement, nothing } from "lit";
import { suggestMapping, type ConsumerNode } from "../mapping.js";
import type { ImportState, Mapping, Preview } from "../types.js";
import { numberText } from "./format.js";
import "./mapping-table.js";
import type { MappingChange } from "./mapping-table.js";
import "./result.js";
import { importStyles } from "./styles.js";

const SCP_COMMAND = "scp pi:/var/lib/evcc/evcc.db .";
/** Anleitung für den Umstieg von evcc in der Dokumentation von voltgate */
export const MIGRATION_GUIDE_URL =
  "https://github.com/voltgate/voltgate/blob/main/docs/migration-from-evcc.md";
const MB = 1024 * 1024;

export class ImportPage extends LitElement {
  static override properties = {
    ctx: { attribute: false },
    state: { state: true },
    mapping: { state: true },
    preview: { state: true },
    busy: { state: true },
    error: { state: true },
  };
  static override styles = importStyles;
  declare ctx: ViewContext;
  declare state: ImportState | null;
  /** Eigene Auswahl; `null`: Vorschläge nach Namen */
  declare mapping: Mapping | null;
  declare preview: Preview | null;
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
    this.busy = false;
    this.error = "";
  }

  private offEnv: (() => void) | undefined;

  override connectedCallback(): void {
    super.connectedCallback();
    // Seitenkopf folgt Hell/Dunkel der Shell
    this.offEnv = this.ctx.onEnvChange(() => this.requestUpdate());
    void this.guard(async () => {
      await this.load();
      await this.follow();
    });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.offEnv?.();
  }

  private get nodes(): ConsumerNode[] {
    return (this.consumers.value?.consumers ?? []).map(({ id, name }) => ({ id, name }));
  }

  private get effectiveMapping(): Mapping {
    return this.mapping ?? suggestMapping(this.state?.sources ?? [], this.nodes);
  }

  override render() {
    return html`<voltgate-page-header
        heading=${this.ctx.t("evcc-import.nav")}
        subtitle=${this.ctx.t("evcc-import.description")}
        theme=${this.ctx.theme()}
      ></voltgate-page-header>
      <div class="stack">
        ${this.renderUpload()}
        ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : nothing}
        ${this.state ? this.renderState(this.state) : nothing}
      </div>`;
  }

  private renderUpload() {
    const t = this.ctx.t;
    return html`<voltgate-card heading=${t("evcc-import.upload.title")}>
      <p data-testid="guide">
        ${t("evcc-import.guide.text")}
        <a href=${MIGRATION_GUIDE_URL} target="_blank" rel="noopener noreferrer"
          >${t("evcc-import.guide.link")}</a
        >
      </p>
      <p>${t("evcc-import.intro")}</p>
      <pre><code>${SCP_COMMAND}</code></pre>
      <p class="hint">${t("evcc-import.scpHint")}</p>
      <div class="actions">${this.renderInput()} ${this.renderFile()}</div>
    </voltgate-card>`;
  }

  private renderInput() {
    const importing = this.state?.phase === "importing";
    return html`<label>
      ${this.ctx.t("evcc-import.upload.label")}
      <input
        type="file"
        accept=".db,application/vnd.sqlite3,application/x-sqlite3"
        ?disabled=${this.busy || importing}
        @change=${this.onFile}
      />
    </label>`;
  }

  private renderFile() {
    const t = this.ctx.t;
    const file = this.state?.file;
    if (!file || this.state?.phase === "importing") return nothing;
    const size = numberText(this.ctx, file.size / MB);
    return html`<span data-testid="uploaded-file"
        >${t("evcc-import.upload.file", { name: file.name, size })}</span
      >
      <voltgate-button
        variant="secondary"
        ?disabled=${this.busy}
        @click=${() => this.run(() => this.discard())}
      >
        ${t("evcc-import.upload.discard")}
      </voltgate-button>`;
  }

  private renderState(state: ImportState) {
    const t = this.ctx.t;
    const error = state.error
      ? html`<p class="error" role="alert" data-testid="import-error">
          ${t(state.error.key, state.error.params)}
        </p>`
      : nothing;
    return html`${error}
    ${state.sources.length > 0 && state.phase !== "importing" ? this.renderMapping(state) : nothing}
    ${state.phase === "importing" ? this.renderProgress(state) : nothing}
    ${state.report ? this.renderReport(state) : nothing}`;
  }

  private renderMapping(state: ImportState) {
    const t = this.ctx.t;
    return html`<voltgate-card heading=${t("evcc-import.mapping.title")}>
        <p class="hint">${t("evcc-import.mapping.hint")}</p>
        <evcc-import-mapping
          .ctx=${this.ctx}
          .sources=${state.sources}
          .nodes=${this.nodes}
          .mapping=${this.effectiveMapping}
          ?disabled=${this.busy}
          @mapping-change=${this.onMappingChange}
        ></evcc-import-mapping>
        ${this.renderActions()}
      </voltgate-card>
      ${this.preview ? this.renderPreview(this.preview) : nothing}`;
  }

  private renderActions() {
    const t = this.ctx.t;
    return html`<div class="actions">
      <voltgate-button ?disabled=${this.busy} @click=${() => this.run(() => this.loadPreview())}>
        ${t("evcc-import.preview.button")}
      </voltgate-button>
      <voltgate-button
        variant="primary"
        ?disabled=${this.busy}
        @click=${() => this.run(() => this.startImport())}
      >
        ${t("evcc-import.import.button")}
      </voltgate-button>
    </div>`;
  }

  private renderPreview(preview: Preview) {
    return html`<voltgate-card
      heading=${this.ctx.t("evcc-import.preview.title")}
      data-testid="preview"
    >
      <evcc-import-preview
        .ctx=${this.ctx}
        .preview=${preview}
        .nodes=${this.nodes}
      ></evcc-import-preview>
    </voltgate-card>`;
  }

  private renderProgress(state: ImportState) {
    const { done, total } = state.progress ?? { done: 0, total: 0 };
    const text = this.ctx.t("evcc-import.import.running", {
      done: numberText(this.ctx, done, 0),
      total: numberText(this.ctx, total, 0),
    });
    return html`<voltgate-card data-testid="import-progress">
      <p role="status">${text}</p>
      <progress max=${Math.max(total, 1)} value=${done}></progress>
    </voltgate-card>`;
  }

  private renderReport(state: ImportState) {
    return html`<voltgate-card heading=${this.ctx.t("evcc-import.report.title")}>
      <evcc-import-report .ctx=${this.ctx} .report=${state.report}></evcc-import-report>
    </voltgate-card>`;
  }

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

  /** Grenze für Fehler der Seite: als Text anzeigen */
  private async guard(action: () => Promise<void>): Promise<void> {
    this.error = "";
    try {
      await action();
    } catch (err) {
      this.error = apiErrorText(this.ctx.t, err);
    }
  }
}

customElements.define("evcc-import-page", ImportPage);
