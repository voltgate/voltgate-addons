import type { DeviceInfo } from "@voltgate/sdk/schema";
import { createViewContext } from "@voltgate/sdk/testing";
import type { ViewContext } from "@voltgate/sdk/view";
import { describe, expect, it, vi } from "vitest";
import "../src/views/detail.js";
import type { TapoDeviceDetail } from "../src/views/detail.js";

function device(addon: string, id = "keller"): DeviceInfo {
  return {
    ...{ id, addon, type: "tapo-plug", name: "Keller", enabled: true, created: 0 },
    ...{ provides: ["switch@1"], model: null, identity: null },
    status: { state: "ok", message: null },
  };
}

function context(api: ViewContext["api"]): ViewContext {
  return {
    ...createViewContext({ addon: "tapo" }),
    addon: { id: "tapo", settings: {} },
    subscribe: () => () => undefined,
    api,
    navigate: vi.fn(),
    t: (key: string, params?: Record<string, string | number>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
    locale: () => "de",
    theme: () => "light",
    onEnvChange: () => () => undefined,
  };
}

async function mount(ctx: ViewContext, info: DeviceInfo): Promise<TapoDeviceDetail> {
  const el = document.createElement("tapo-device-detail") as TapoDeviceDetail;
  el.ctx = ctx;
  el.device = info;
  document.body.append(el);
  // Antwort von `api` abwarten, dann das Rendern
  await new Promise((resolve) => setTimeout(resolve, 0));
  await el.updateComplete;
  return el;
}

describe("Tapo-Detail (Slot device.detail)", () => {
  it("zeigt das erkannte Protokoll einer Tapo-Steckdose", async () => {
    const api = vi.fn(() => Promise.resolve({ protocol: "TPAP" })) as ViewContext["api"];
    const el = await mount(context(api), device("tapo"));
    expect(api).toHaveBeenCalledWith("protocol/keller");
    const text = el.renderRoot.querySelector("[data-testid=tapo-protocol]")?.textContent;
    expect(text?.trim()).toBe('tapo.detail.protocol {"protocol":"TPAP"}');
  });

  it("zeigt „noch nicht erkannt“ ohne Anmeldung und nichts bei anderen Addons", async () => {
    const api = vi.fn(() => Promise.resolve({ protocol: null })) as ViewContext["api"];
    const el = await mount(context(api), device("tapo"));
    expect(el.renderRoot.textContent).toContain("tapo.detail.unknown");
    const other = await mount(context(api), device("shelly", "plug"));
    expect(other.renderRoot.querySelector("[data-testid=tapo-protocol]")).toBeNull();
    expect(api).toHaveBeenCalledTimes(1);
  });
});
