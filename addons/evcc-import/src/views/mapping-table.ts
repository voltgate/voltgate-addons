// Zuordnungstabelle: je evcc-Quelle ein Ziel in voltgate (feste Messreihe, Verbraucher oder nichts);
// meldet Änderungen als `mapping-change` mit `{ source, target }`
import type { ViewContext } from "@voltgate/sdk/view";
import { html, LitElement } from "lit";
import type { ConsumerNode } from "../mapping.js";
import type { Mapping, SourceItem } from "../types.js";
import { numberText, rangeText } from "./format.js";
import { importStyles } from "./styles.js";

export interface MappingChange {
  source: string;
  target: string | null;
}

export class MappingTable extends LitElement {
  static override properties = {
    ctx: { attribute: false },
    sources: { attribute: false },
    nodes: { attribute: false },
    mapping: { attribute: false },
    disabled: { type: Boolean },
  };
  static override styles = importStyles;
  declare ctx: ViewContext;
  declare sources: SourceItem[];
  declare nodes: ConsumerNode[];
  declare mapping: Mapping;
  declare disabled: boolean;

  constructor() {
    super();
    this.sources = [];
    this.nodes = [];
    this.mapping = {};
    this.disabled = false;
  }

  override render() {
    return html`<ul class="rows">
      ${this.sources.map((item) => this.renderRow(item))}
    </ul>`;
  }

  private renderRow(item: SourceItem) {
    const id = `target-${item.source.replace(/[^a-zA-Z0-9-]/g, "_")}`;
    return html`<li class="row" data-testid="mapping-row">
      <label for=${id}>
        <strong>${item.title}</strong>
        <span class="hint">${this.details(item)}</span>
      </label>
      <select id=${id} ?disabled=${this.disabled} @change=${(e: Event) => this.change(item, e)}>
        ${this.options(item)}
      </select>
    </li>`;
  }

  private details(item: SourceItem): string {
    const t = this.ctx.t;
    const parts = [
      item.slots > 0
        ? t("evcc-import.mapping.slots", { count: numberText(this.ctx, item.slots) })
        : "",
      item.sessions > 0 ? t("evcc-import.mapping.sessions", { count: item.sessions }) : "",
      item.first !== null ? rangeText(this.ctx, item.first, item.last) : "",
    ];
    return parts.filter((part) => part !== "").join(" · ");
  }

  private options(item: SourceItem) {
    const selected = this.mapping[item.source] ?? "";
    const targets =
      item.kind === "consumer"
        ? this.nodes.map((node) => ({ value: node.id, label: node.name }))
        : [{ value: item.kind, label: this.ctx.t(`evcc-import.target.${item.kind}`) }];
    return html`${targets.map(
        (target) =>
          html`<option value=${target.value} ?selected=${target.value === selected}>
            ${target.label}
          </option>`,
      )}
      <option value="" ?selected=${selected === ""}>
        ${this.ctx.t("evcc-import.mapping.skip")}
      </option>`;
  }

  private change(item: SourceItem, event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    const detail: MappingChange = { source: item.source, target: value === "" ? null : value };
    this.dispatchEvent(
      new CustomEvent("mapping-change", { detail, bubbles: true, composed: true }),
    );
  }
}

customElements.define("evcc-import-mapping", MappingTable);
