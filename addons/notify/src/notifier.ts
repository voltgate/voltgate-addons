// Stellt Meldungen zu: Über Meldungen der Geräte entscheidet der Core (`notify`), über allgemeine die
// Addon-Seite, dann die zwei Schalter je Kanal. Meldungen aus der Ruhezeit und nach einem Fehler
// warten in der `MessageQueue`; eine Prüfung je Minute sendet sie gesammelt.
// Titel und Text übersetzt der Core (`ctx.translate`), damit auch Texte anderer Addons passen.
// Im Log nie Titel, Text, Adresse, Topic, Token oder Chat-ID, nur Ereignis und Kanaltyp
import {
  failureLog,
  type AddonContext,
  type DeviceContext,
  type FailureLog,
  type Reason,
  type SettingValues,
  type VoltgateEvent,
} from "@voltgate/sdk/worker";
import { senderFor, type ChannelType, type Notification, type Sender } from "./channels.js";
import { digestTitle, splitParts, toNotification, type RenderedEntry } from "./digest.js";
import { accepts, classify, isQuiet, titleKey } from "./filter.js";
import { MessageQueue, type QueueEntry } from "./queue.js";

/** So oft prüft das Addon, ob wartende Meldungen fällig sind */
const CHECK_MS = 60_000;
/** `ctx.translate` nimmt höchstens 50 Texte je Aufruf */
const TRANSLATE_MAX = 50;

type Timer = ReturnType<AddonContext["clock"]["setInterval"]>;

interface Channel {
  device: DeviceContext;
  type: ChannelType;
  config: SettingValues;
  send: Sender;
  failures: FailureLog;
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export class Notifier {
  private readonly channels = new Map<string, Channel>();
  private readonly queue: MessageQueue;
  private timer: Timer | null = null;
  private flushing = false;

  constructor(private readonly ctx: AddonContext) {
    this.queue = new MessageQueue(ctx);
  }

  async start(): Promise<void> {
    await this.queue.load();
    this.timer = this.ctx.clock.setInterval(() => void this.check(), CHECK_MS);
    this.reportChannels();
  }

  stop(): void {
    this.timer?.cancel();
    this.timer = null;
  }

  register(device: DeviceContext, type: ChannelType, config: SettingValues): void {
    const failures = failureLog(device.logger, "notification failed", "notification recovered");
    this.channels.set(device.id, {
      ...{ device, type, config, failures, send: senderFor(type, config) },
    });
    this.reportChannels();
  }

  unregister(id: string): void {
    this.channels.delete(id);
    this.reportChannels();
  }

  /** Fehlergrenze je Ereignis: Fehler eines Kanals meldet der Kanal (Status und Log) */
  async dispatch(event: VoltgateEvent): Promise<void> {
    const targets = this.targetsOf(event);
    if (targets.length === 0) {
      this.ctx.logger.debug("notification not wanted", { event: event.event });
      return;
    }
    const quiet = await this.quiet();
    await Promise.all(targets.map((channel) => this.deliver(channel, event, quiet)));
  }

  /** Testnachricht in der eingestellten Sprache */
  async testMessage(): Promise<Notification> {
    const texts = [{ key: "notify.test.title" }, { key: "notify.test.message" }];
    const [title = "", message = ""] = await this.translate(texts);
    return { event: "notify.test", title, message, data: {} };
  }

  /** Kanäle für das Ereignis; den Ausfall eines Kanals melden nur die anderen */
  private targetsOf(event: VoltgateEvent): Channel[] {
    const kind = classify(event, this.ctx.settings.all());
    if (kind === null) return [];
    const failed = event.event === "device.unreachable" ? event.data.device : undefined;
    return [...this.channels.values()].filter(
      (channel) => channel.device.id !== failed && accepts(channel.config, kind),
    );
  }

  /** Sofort senden; in der Ruhezeit, hinter wartenden Meldungen und nach einem Fehler einreihen */
  private async deliver(channel: Channel, event: VoltgateEvent, quiet: boolean): Promise<void> {
    const { type, device } = channel;
    const message = { channel: device.id, type, event };
    if (quiet) return this.queue.add(message, "quiet");
    if (this.queue.waiting(device.id).length > 0) return this.queue.add(message, "waiting");
    const texts = [{ key: titleKey(event.event) }, event.text];
    const sent = await this.send(channel, event.event, async () => {
      const [title = "", text = ""] = await this.translate(texts);
      return { event: event.event, title, message: text, data: event.data };
    });
    if (!sent) await this.queue.add(message, "failed");
  }

  /** Prüfung je Minute; eine laufende wartet niemand ab, die nächste holt nach */
  private async check(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      await this.queue.expire();
      if (this.queue.channels().length > 0 && !(await this.quiet())) await this.flush();
    } catch (err) {
      this.checkFailed(err);
    } finally {
      this.flushing = false;
    }
  }

  /**
   * Meldungen eines Kanals, der gerade nicht läuft, bleiben bis zum Verfall liegen. Fehlergrenze je
   * Kanal: Die Prüfung endet erst, wenn alle fertig sind, sonst sendete die nächste doppelt
   */
  private async flush(): Promise<void> {
    const running = this.queue.channels().flatMap((id) => this.channels.get(id) ?? []);
    await Promise.all(
      running.map((channel) => this.flushChannel(channel).catch((err) => this.checkFailed(err))),
    );
  }

  private checkFailed(err: unknown): void {
    this.ctx.logger.warn("notification queue check failed", { error: errorText(err) });
  }

  /** Teil für Teil, damit ein Fehler nichts doppelt sendet; danach wartet der Rest auf den nächsten Versuch */
  private async flushChannel(channel: Channel): Promise<void> {
    const entries = this.queue.due(channel.device.id);
    if (entries.length === 0) return;
    const { timezone } = await this.ctx.location();
    const parts = splitParts(await this.renderEntries(entries), timezone);
    const titles = await this.translate(parts.map(digestTitle));
    for (const [index, part] of parts.entries()) {
      const notification = toNotification(part, titles[index] ?? "");
      if (!(await this.send(channel, notification.event, () => Promise.resolve(notification)))) {
        return this.queue.failed(this.queue.waiting(channel.device.id));
      }
      await this.queue.sent(part.items.map((item) => item.entry));
      const count = part.items.length;
      this.ctx.logger.info("notifications delivered", { channel: channel.type, count });
    }
  }

  private async renderEntries(entries: readonly QueueEntry[]): Promise<RenderedEntry[]> {
    const texts = entries.flatMap(({ event }) => [{ key: titleKey(event.event) }, event.text]);
    const translated = await this.translate(texts);
    return entries.map((entry, index) => ({
      ...{ entry, title: translated[2 * index] ?? "", message: translated[2 * index + 1] ?? "" },
    }));
  }

  /** Meldet Erfolg und Fehler am Kanal; `false` nach einem Fehler */
  private async send(
    { device, type, send, failures }: Channel,
    event: string,
    render: () => Promise<Notification>,
  ): Promise<boolean> {
    const started = device.clock.now();
    try {
      await send(await render());
      const ms = device.clock.now() - started;
      device.logger.debug("notification sent", { event, channel: type, ms });
      failures.recovered({ channel: type });
      device.status("ok");
      return true;
    } catch (err) {
      failures.failed(errorText(err), { event });
      device.status("error", errorText(err).slice(0, 500));
      return false;
    }
  }

  private async translate(texts: readonly Reason[]): Promise<string[]> {
    const language = this.ctx.settings.get<string>("language") ?? "de";
    const result: string[] = [];
    for (let start = 0; start < texts.length; start += TRANSLATE_MAX) {
      const block = texts.slice(start, start + TRANSLATE_MAX);
      result.push(...(await this.ctx.translate(language, block)));
    }
    return result;
  }

  /** Sagt dem Core, wie viele Kanäle Meldungen der Geräte annehmen (Hinweis im Gerätedetail) */
  private reportChannels(): void {
    const accepting = [...this.channels.values()].filter((c) => accepts(c.config, "device"));
    this.ctx.notifications.status(accepting.length).catch((err: unknown) => {
      this.ctx.logger.warn("notification channels not reported", { error: errorText(err) });
    });
  }

  private async quiet(): Promise<boolean> {
    const { timezone } = await this.ctx.location();
    const settings = this.ctx.settings;
    const now = this.ctx.clock.now();
    return isQuiet(now, settings.get("quietFrom"), settings.get("quietTo"), timezone);
  }
}
