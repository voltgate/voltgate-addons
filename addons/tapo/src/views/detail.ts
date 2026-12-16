// Slot `device.detail`: zeigt bei Tapo-Steckdosen das erkannte Protokoll (KLAP oder TPAP)
import type { DeviceInfo } from "@voltgate/sdk/schema";
import { apiErrorText, type ViewContext } from "@voltgate/sdk/view";
import { html, LitElement, nothing, type PropertyValues } from "lit";

export class TapoDeviceDetail extends LitElement {
  static override properties = {
    ctx: { attribute: false },
    device: { attribute: false },
    protocol: { state: true },
    error: { state: true },
  };
  declare ctx: ViewContext;
  declare device: DeviceInfo | undefined;
  declare protocol: string | null;
  declare error: string;

  constructor() {
    super();
    this.device = undefined;
    this.protocol = null;
    this.error = "";
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (changed.has("device") && this.device?.addon === "tapo") void this.load(this.device.id);
  }

  override render() {
    if (this.device?.addon !== "tapo") return nothing;
    if (this.error) return html`<p class="error" role="alert">${this.error}</p>`;
    const protocol = this.protocol ?? this.ctx.t("tapo.detail.unknown");
    return html`<p data-testid="tapo-protocol">
      ${this.ctx.t("tapo.detail.protocol", { protocol })}
    </p>`;
  }

  /** Fehlergrenze: Protokoll aus der Route des Addons */
  private async load(id: string): Promise<void> {
    try {
      const result = await this.ctx.api<{ protocol: string | null }>(`protocol/${id}`);
      this.protocol = result.protocol;
      this.error = "";
    } catch (err) {
      this.error = apiErrorText(this.ctx.t, err);
    }
  }
}

customElements.define("tapo-device-detail", TapoDeviceDetail);
