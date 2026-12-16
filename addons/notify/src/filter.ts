// Welche Ereignisse ein Kanal sendet (Schalter in der Config des Kanals) und die Ruhezeit
import { parseTimeOfDay, timeOfDay, type SettingValues } from "@voltgate/sdk/worker";

/** Ereignis → Schalter in der Kanal-Config; alles andere fällt unter `otherEvents` */
export const EVENT_TOGGLES: Record<string, string> = {
  "session.started": "sessionStarted",
  "session.ended": "sessionEnded",
  "device.unreachable": "deviceUnreachable",
  "control.paused": "controlPaused",
  "update.available": "updateAvailable",
  "addon.failed": "addonFailed",
  "strategy-plan.plan.missed": "planMissed",
};
export const OTHER_EVENTS = "otherEvents";

/** Standard, wenn der Schalter in der Config fehlt */
const DEFAULT_ON = new Set([
  "sessionEnded",
  "deviceUnreachable",
  "controlPaused",
  "updateAvailable",
  "addonFailed",
  "planMissed",
]);

export function toggleOf(event: string): string {
  return EVENT_TOGGLES[event] ?? OTHER_EVENTS;
}

export function wants(config: SettingValues, event: string): boolean {
  const toggle = toggleOf(event);
  const value = config[toggle];
  return typeof value === "boolean" ? value : DEFAULT_ON.has(toggle);
}

/** Ruhezeit `from`–`to` (HH:MM, auch über Mitternacht); leer oder gleich = keine */
export function isQuiet(now: number, from: unknown, to: unknown, timezone: string): boolean {
  const start = typeof from === "string" ? parseTimeOfDay(from) : null;
  const end = typeof to === "string" ? parseTimeOfDay(to) : null;
  if (start === null || end === null || start === end) return false;
  const minute = parseTimeOfDay(timeOfDay(now, timezone)) ?? 0;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}
