// Nachrichten aus wartenden Meldungen, rein: eine Meldung mit Uhrzeit vor dem Text, mehrere als
// Sammelnachricht mit einer Zeile je Meldung, aufgeteilt nach der Länge
import { timeOfDay, type Reason } from "@voltgate/sdk/worker";
import type { Notification } from "./channels.js";
import type { QueueEntry } from "./queue.js";

/** Telegram und ntfy nehmen rund 4096 Bytes; der Rest bleibt für den Titel */
export const MAX_TEXT_BYTES = 3500;
export const DIGEST_EVENT = "notify.digest";

export interface RenderedEntry {
  entry: QueueEntry;
  title: string;
  message: string;
}

/** Teil einer Zustellung: nach dem Senden verlassen genau diese Einträge die Warteschlange */
export interface DigestPart {
  items: RenderedEntry[];
  /** Text der Nachricht */
  text: string;
}

const bytes = (text: string): number => new TextEncoder().encode(text).length;

/** Kürzt auf `max` Bytes mit „…“, ohne ein Zeichen zu zerteilen */
export function truncate(text: string, max: number): string {
  if (bytes(text) <= max) return text;
  let result = "";
  let left = max - bytes("…");
  for (const char of text) {
    left -= bytes(char);
    if (left < 0) break;
    result += char;
  }
  return `${result}…`;
}

/** Zeilen „23:10 Text“ in Teile von höchstens `MAX_TEXT_BYTES` */
export function splitParts(rendered: readonly RenderedEntry[], timezone: string): DigestPart[] {
  const parts: DigestPart[] = [];
  for (const item of rendered) {
    const time = timeOfDay(item.entry.event.ts, timezone);
    const line = truncate(`${time} ${item.message}`, MAX_TEXT_BYTES);
    const last = parts.at(-1);
    if (last && bytes(`${last.text}\n${line}`) <= MAX_TEXT_BYTES) {
      last.items.push(item);
      last.text += `\n${line}`;
    } else parts.push({ items: [item], text: line });
  }
  return parts;
}

/** Titel der Sammelnachricht; eine einzelne Meldung behält ihren eigenen */
export const digestTitle = (part: DigestPart): Reason => ({
  key: "notify.digest.title",
  params: { count: part.items.length },
});

export function toNotification(part: DigestPart, digest: string): Notification {
  const [first] = part.items;
  if (first && part.items.length === 1) {
    const { event, data } = first.entry.event;
    return { event, title: first.title, message: part.text, data };
  }
  const items = part.items.map(({ entry: { event }, title, message }) => ({
    ...{ event: event.event, title, message, ts: event.ts, data: event.data },
  }));
  return { event: DIGEST_EVENT, title: digest, message: part.text, data: { items } };
}
