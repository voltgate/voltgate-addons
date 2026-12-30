// Benachrichtigungen: Kanäle (`notify-ntfy`, `notify-telegram`, `notify-webhook`) als Gerätetypen
// ohne Capabilities; das Addon abonniert alle Ereignisse und verteilt sie (siehe notifier.ts)
import {
  defineAddon,
  type DeviceContext,
  type DeviceHandle,
  type DeviceType,
  type SettingValues,
  type TestResult,
} from "@voltgate/sdk/worker";
import { senderFor, type ChannelType } from "./channels.js";
import { Notifier } from "./notifier.js";

let notifier: Notifier | null = null;

function current(): Notifier {
  if (!notifier) throw new Error("notify not started");
  return notifier;
}

function channelDevice(ctx: DeviceContext, type: ChannelType, config: SettingValues): DeviceHandle {
  return {
    start: () => {
      current().register(ctx, type, config);
      ctx.status("ok");
    },
    stop: () => notifier?.unregister(ctx.id),
    test: () => sendTest(type, config),
  };
}

/** „Testnachricht senden“ */
async function sendTest(type: ChannelType, config: SettingValues): Promise<TestResult> {
  try {
    await senderFor(type, config)(await current().testMessage());
    return { ok: true, message: { key: "notify.test.sent" } };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return { ok: false, message: { key: "notify.test.failed", params: { error } } };
  }
}

const channel = (type: ChannelType): DeviceType => ({
  create: (ctx, config) => channelDevice(ctx, type, config),
});

export default defineAddon({
  async start(ctx) {
    const instance = new Notifier(ctx);
    await instance.start();
    notifier = instance;
    ctx.events.on("*", (event) => instance.dispatch(event));
  },
  stop() {
    notifier?.stop();
    notifier = null;
  },
  devices: {
    "notify-ntfy": channel("ntfy"),
    "notify-telegram": channel("telegram"),
    "notify-webhook": channel("webhook"),
  },
});
