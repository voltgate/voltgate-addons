// Einordnung der Ereignisse: Über Meldungen der Geräte entscheidet der Core (`notify`), über
// allgemeine die Schalter der Addon-Seite; je Kanal zwei Schalter. Dazu Titel und Ruhezeit
import {
  parseTimeOfDay,
  timeOfDay,
  type SettingValues,
  type VoltgateEvent,
} from "@voltgate/sdk/worker";

/** Meldung eines Geräts oder allgemeine Meldung */
export type MessageClass = "device" | "general";

const OTHER = "otherEvents";

/** Allgemeines Ereignis → Schalter der Addon-Seite; alles andere fällt unter `otherEvents` */
const GENERAL_TOGGLES: Record<string, string> = {
  "control.paused": "controlPaused",
  "update.available": "updateAvailable",
  "addon.failed": "addonFailed",
};

const DEVICE_TITLES: Record<string, string> = {
  "consumer.started": "started",
  "consumer.finished": "finished",
  "device.unreachable": "deviceUnreachable",
  "strategy-plan.plan.missed": "planMissed",
};

const CHANNEL_SWITCHES: Record<MessageClass, string> = {
  device: "deviceMessages",
  general: "generalMessages",
};

/** `null`: nicht zustellen. Fehlt ein Schalter, gilt die Vorgabe (nur `otherEvents` ist aus) */
export function classify(
  event: Pick<VoltgateEvent, "event" | "notify">,
  settings: SettingValues,
): MessageClass | null {
  if (event.notify !== undefined) return event.notify ? "device" : null;
  const toggle = GENERAL_TOGGLES[event.event] ?? OTHER;
  const value = settings[toggle];
  const wanted = typeof value === "boolean" ? value : toggle !== OTHER;
  return wanted ? "general" : null;
}

/** Nimmt der Kanal solche Meldungen an? Ab Werk beide */
export function accepts(config: SettingValues, kind: MessageClass): boolean {
  return config[CHANNEL_SWITCHES[kind]] !== false;
}

/** Schlüssel des Titels */
export function titleKey(event: string): string {
  return `notify.title.${DEVICE_TITLES[event] ?? GENERAL_TOGGLES[event] ?? OTHER}`;
}

/** Ruhezeit `from`–`to` (HH:MM, auch über Mitternacht); leer oder gleich = keine */
export function isQuiet(now: number, from: unknown, to: unknown, timezone: string): boolean {
  const start = typeof from === "string" ? parseTimeOfDay(from) : null;
  const end = typeof to === "string" ? parseTimeOfDay(to) : null;
  if (start === null || end === null || start === end) return false;
  const minute = parseTimeOfDay(timeOfDay(now, timezone)) ?? 0;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}
