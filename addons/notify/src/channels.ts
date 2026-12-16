// Kanäle für Benachrichtigungen: ntfy (JSON an die Server-Adresse), Telegram (Bot-API `sendMessage`)
// und Webhook (JSON mit `event`, `title`, `message`, `data`)
import type { SettingValues } from "@voltgate/sdk/worker";

export const CHANNEL_TYPES = ["ntfy", "telegram", "webhook"] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

export interface Notification {
  event: string;
  title: string;
  message: string;
  data: Record<string, unknown>;
}

export type Sender = (notification: Notification) => Promise<void>;

const TIMEOUT_MS = 10_000;
const TELEGRAM_API = "https://api.telegram.org";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export function senderFor(type: ChannelType, config: SettingValues): Sender {
  if (type === "ntfy") return (n) => sendNtfy(config, n);
  if (type === "telegram") return (n) => sendTelegram(config, n);
  return (n) => sendWebhook(config, n);
}

/** ntfy: `POST <server>` mit `{topic, title, message}` (UTF-8 im Body statt in Headern) */
async function sendNtfy(config: SettingValues, n: Notification): Promise<void> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (text(config.token)) headers.authorization = `Bearer ${text(config.token)}`;
  const body = { topic: text(config.topic), title: n.title, message: n.message };
  await send(text(config.server).replace(/\/+$/, "") || "https://ntfy.sh", "POST", headers, body);
}

/** Telegram: `POST <api>/bot<token>/sendMessage` mit Klartext (ohne Markdown, nichts zu escapen) */
async function sendTelegram(config: SettingValues, n: Notification): Promise<void> {
  const base = text(config.apiUrl).replace(/\/+$/, "") || TELEGRAM_API;
  const url = `${base}/bot${text(config.botToken)}/sendMessage`;
  const body = { chat_id: text(config.chatId), text: `${n.title}\n${n.message}` };
  await send(url, "POST", { "content-type": "application/json" }, body);
}

async function sendWebhook(config: SettingValues, n: Notification): Promise<void> {
  const headers = { "content-type": "application/json", ...headersOf(config.headers) };
  const method = config.method === "PUT" ? "PUT" : "POST";
  await send(text(config.url), method, headers, n);
}

/** `Name: Wert` je Eintrag; Einträge ohne Doppelpunkt fallen weg */
export function headersOf(value: unknown): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of Array.isArray(value) ? value : []) {
    const at = typeof line === "string" ? line.indexOf(":") : -1;
    if (at > 0)
      headers[(line as string).slice(0, at).trim()] = (line as string).slice(at + 1).trim();
  }
  return headers;
}

async function send(url: string, method: string, headers: Record<string, string>, body: unknown) {
  if (!url) throw new Error("No address configured");
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, { method, headers, body: JSON.stringify(body), signal });
  } catch (err) {
    const reason = err instanceof Error && err.cause instanceof Error ? err.cause : err;
    throw new Error(
      `Not reachable (${reason instanceof Error ? reason.message : String(reason)})`,
      {
        cause: err,
      },
    );
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 200);
    throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ""}`);
  }
}
