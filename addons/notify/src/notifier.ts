// Verteilt Ereignisse an die Kanäle: Filter pro Kanal, Ruhezeit und Sprache aus den Addon-Settings.
// Titel und Text übersetzt der Core (`ctx.translate`), damit auch Texte anderer Addons passen.
// Im Log nie Titel, Text, Adresse, Topic, Token oder Chat-ID, nur Ereignis und Kanaltyp
import type {
  AddonContext,
  DeviceContext,
  Reason,
  SettingValues,
  VoltgateEvent,
} from "@voltgate/sdk/worker";
import { senderFor, type ChannelType, type Notification, type Sender } from "./channels.js";
import { isQuiet, toggleOf, wants } from "./filter.js";

interface Channel {
  device: DeviceContext;
  type: ChannelType;
  config: SettingValues;
  send: Sender;
}

export class Notifier {
  private readonly channels = new Map<string, Channel>();

  constructor(private readonly ctx: AddonContext) {}

  register(device: DeviceContext, type: ChannelType, config: SettingValues): void {
    this.channels.set(device.id, { device, type, config, send: senderFor(type, config) });
  }

  unregister(id: string): void {
    this.channels.delete(id);
  }

  /** Fehlergrenze je Ereignis: Fehler eines Kanals meldet der Kanal (Status und Log) */
  async dispatch(event: VoltgateEvent): Promise<void> {
    const targets = [...this.channels.values()].filter((c) => wants(c.config, event.event));
    if (targets.length === 0) {
      this.ctx.logger.debug("notification not wanted", { event: event.event });
      return;
    }
    if (await this.quiet()) {
      this.ctx.logger.info("notification dropped (quiet hours)", { event: event.event });
      return;
    }
    const title = { key: `notify.title.${toggleOf(event.event)}` };
    const notification = await this.render(event.event, title, event.text, event.data);
    await Promise.all(targets.map((channel) => deliver(channel, notification)));
  }

  /** Testnachricht in der eingestellten Sprache */
  testMessage(): Promise<Notification> {
    return this.render(
      "notify.test",
      { key: "notify.test.title" },
      { key: "notify.test.message" },
      {},
    );
  }

  private async render(
    event: string,
    title: Reason,
    text: Reason,
    data: Record<string, unknown>,
  ): Promise<Notification> {
    const language = this.ctx.settings.get<string>("language") ?? "de";
    const [titleText = "", message = ""] = await this.ctx.translate(language, [title, text]);
    return { event, title: titleText, message, data };
  }

  private async quiet(): Promise<boolean> {
    const { timezone } = await this.ctx.location();
    const settings = this.ctx.settings;
    const now = this.ctx.clock.now();
    return isQuiet(now, settings.get("quietFrom"), settings.get("quietTo"), timezone);
  }
}

async function deliver(channel: Channel, notification: Notification): Promise<void> {
  const { device } = channel;
  const started = device.clock.now();
  try {
    await channel.send(notification);
    const fields = { event: notification.event, channel: channel.type };
    device.logger.debug("notification sent", { ...fields, ms: device.clock.now() - started });
    device.status("ok");
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    channel.device.logger.warn("notification failed", { event: notification.event, error });
    channel.device.status("error", error.slice(0, 500));
  }
}
