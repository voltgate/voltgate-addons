// Warteschlange im KV für Meldungen aus der Ruhezeit und nach einem gescheiterten Versand, je Kanal
// in der Reihenfolge der Ereignisse. Übersteht einen Neustart; Verfall und Höchstzahl begrenzen sie
import type { AddonContext, VoltgateEvent } from "@voltgate/sdk/worker";
import type { ChannelType } from "./channels.js";

const KEY = "queue";
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Mehr Meldungen warten nie; die älteste fällt weg */
export const MAX_ENTRIES = 200;
/** Verfall nach dem ersten Versuch bzw. nach dem Ereignis */
const MAX_RETRY_MS = 24 * HOUR_MS;
const MAX_AGE_MS = 48 * HOUR_MS;
/** Abstände der Versuche; der letzte gilt für alle weiteren */
const RETRY_MINUTES = [1, 5, 15, 60];

export interface QueueEntry {
  /** Verbindung des Kanals */
  channel: string;
  /** Fürs Log, auch wenn der Kanal gerade nicht läuft */
  type: ChannelType;
  event: Pick<VoltgateEvent, "event" | "ts" | "text" | "data">;
  /** Erster gescheiterter Versuch; `null`, solange die Meldung nur wartet */
  firstTry: number | null;
  /** Gescheiterte Versuche */
  tries: number;
  nextTry: number;
}

type DropReason = "expired" | "full";

function retryDelay(tries: number): number {
  const index = Math.min(tries, RETRY_MINUTES.length) - 1;
  return (RETRY_MINUTES[index] ?? 1) * MINUTE_MS;
}

/** Der Eintrag nach einem gescheiterten Versuch */
function failed(entry: QueueEntry, now: number): QueueEntry {
  const tries = entry.tries + 1;
  return { ...entry, firstTry: entry.firstTry ?? now, tries, nextTry: now + retryDelay(tries) };
}

function isExpired({ event, firstTry }: QueueEntry, now: number): boolean {
  if (now - event.ts > MAX_AGE_MS) return true;
  return firstTry !== null && now - firstTry > MAX_RETRY_MS;
}

export class MessageQueue {
  private entries: QueueEntry[] = [];
  /** Schreibzugriffe nacheinander, damit der letzte Stand gewinnt */
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly ctx: Pick<AddonContext, "kv" | "clock" | "logger">) {}

  async load(): Promise<void> {
    this.entries = (await this.ctx.kv.get<QueueEntry[]>(KEY)) ?? [];
  }

  /** Kanäle mit wartenden Meldungen */
  channels(): string[] {
    return [...new Set(this.entries.map((entry) => entry.channel))];
  }

  waiting(channel: string): QueueEntry[] {
    return this.entries.filter((entry) => entry.channel === channel);
  }

  /** Alle Meldungen des Kanals, sobald die älteste fällig ist, sonst keine */
  due(channel: string): QueueEntry[] {
    const waiting = this.waiting(channel);
    const [first] = waiting;
    return first && first.nextTry <= this.ctx.clock.now() ? waiting : [];
  }

  /** `reason` = `failed`, wenn der erste Versand gerade gescheitert ist */
  async add(
    message: Pick<QueueEntry, "channel" | "type" | "event">,
    reason: "quiet" | "waiting" | "failed",
  ): Promise<void> {
    const now = this.ctx.clock.now();
    const { event, ts, text, data } = message.event;
    const { channel, type } = message;
    const fresh = {
      ...{ channel, type, event: { event, ts, text, data } },
      ...{ firstTry: null, tries: 0, nextTry: now },
    };
    this.entries.push(reason === "failed" ? failed(fresh, now) : fresh);
    this.ctx.logger.info("notification queued", { event, channel: type, reason });
    while (this.entries.length > MAX_ENTRIES) this.drop(this.entries.shift(), "full");
    await this.persist();
  }

  async sent(entries: readonly QueueEntry[]): Promise<void> {
    this.entries = this.entries.filter((entry) => !entries.includes(entry));
    await this.persist();
  }

  async failed(entries: readonly QueueEntry[]): Promise<void> {
    const now = this.ctx.clock.now();
    this.entries = this.entries.map((entry) =>
      entries.includes(entry) ? failed(entry, now) : entry,
    );
    await this.persist();
  }

  async expire(): Promise<void> {
    const now = this.ctx.clock.now();
    const expired = this.entries.filter((entry) => isExpired(entry, now));
    if (expired.length === 0) return;
    expired.forEach((entry) => this.drop(entry, "expired"));
    await this.sent(expired);
  }

  private drop(entry: QueueEntry | undefined, reason: DropReason): void {
    if (!entry) return;
    const fields = { event: entry.event.event, channel: entry.type, reason };
    this.ctx.logger.warn("notification dropped", fields);
  }

  /** Ein Fehler beim Schreiben verliert nichts: Der Stand liegt im Speicher, der nächste Schreibzugriff holt es nach */
  private persist(): Promise<void> {
    this.writing = this.writing.then(async () => {
      try {
        await this.ctx.kv.set(KEY, this.entries);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        this.ctx.logger.warn("notification queue not saved", { error });
      }
    });
    return this.writing;
  }
}
