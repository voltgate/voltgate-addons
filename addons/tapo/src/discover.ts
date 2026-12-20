// Discovery der Tapo-Steckdosen (`discover.scan`): TDP-Probe wie die Tapo-App an die Broadcast-Adressen
// aller Schnittstellen, 3 Sendungen im Abstand von 1 s, Antworten bis 4 s nach dem Start; je IP zählt
// die erste. Danach Reverse-DNS (1 s) und die E-Mail des zuletzt angemeldeten Kontos als Vorbelegung.
// Wartezeiten sind echte Zeit (im Zeitraffer mal `timeScale`). Kein Fehler bricht die Suche des Core ab.
import type { AddonContext, DiscoveredDevice, TimerHandle } from "@voltgate/sdk/worker";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createSocket, type Socket } from "node:dgram";
import { EMAIL_KEY } from "./devices.js";
import { errorMessage } from "./errors.js";
import { broadcastTargets, reverseName, TDP_PORT } from "./net.js";
import { buildProbe, parseAnswer, skipReason, toDiscovered, type TdpAnswer } from "./tdp.js";

const SENDS = 3;
const SEND_GAP_MS = 1_000;
const COLLECT_MS = 4_000;
const DNS_TIMEOUT_MS = 1_000;
const MAX_HOSTNAME = 63;

/** Einmal je Worker beim ersten Scan erzeugt (die Antworten selbst sind unverschlüsselt) */
let publicKeyPem: string | undefined;

interface Probe {
  targets: number;
  answers: TdpAnswer[];
}

export async function scan(ctx: AddonContext): Promise<DiscoveredDevice[]> {
  const probe = await probeOrNothing(ctx);
  if (!probe) return [];
  const plugs = probe.answers.filter((answer) => skipReason(answer) === null);
  const email = await storedEmail(ctx);
  const devices = await Promise.all(
    plugs.map(async (plug) => toDiscovered(plug, await hostnameOf(ctx, plug.ip), email)),
  );
  const fields = { targets: probe.targets, answers: probe.answers.length, plugs: plugs.length };
  ctx.logger.info("tapo scan finished", fields);
  return devices.filter((device) => device !== null);
}

/** Fehlergrenze: Bind- und Sendefehler leeren nur die Liste dieses Addons */
async function probeOrNothing(ctx: AddonContext): Promise<Probe | null> {
  try {
    return await probe(ctx);
  } catch (err) {
    ctx.logger.warn("tapo scan failed", { error: errorMessage(err) });
    return null;
  }
}

async function probe(ctx: AddonContext): Promise<Probe> {
  const targets = broadcastTargets();
  if (targets.length === 0) return { targets: 0, answers: [] };
  const answers = new Map<string, TdpAnswer | null>();
  const socket = createSocket("udp4");
  socket.on("message", (packet, from) => collect(ctx, answers, packet, from.address));
  socket.on("error", (err) => ctx.logger.debug("tapo socket error", { error: errorMessage(err) }));
  try {
    await bind(socket);
    socket.setBroadcast(true);
    await sendRounds(ctx, socket, buildProbe(publicKey(), randomBytes(4)), targets);
  } finally {
    socket.close();
  }
  return { targets: targets.length, answers: [...answers.values()].filter((a) => a !== null) };
}

/** Je IP die erste Antwort; übersprungene einmal ins Debug-Log (ohne Inhalt der Antwort) */
function collect(
  ctx: AddonContext,
  answers: Map<string, TdpAnswer | null>,
  packet: Buffer,
  from: string,
): void {
  const answer = parseAnswer(packet);
  const ip = answer?.ip ?? from;
  if (answers.has(ip)) return;
  answers.set(ip, answer);
  const reason = answer ? skipReason(answer) : "invalid";
  if (reason) ctx.logger.debug("tapo answer skipped", { ip, reason });
}

function bind(socket: Socket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once("error", reject);
    socket.bind(0, () => {
      socket.off("error", reject);
      resolve();
    });
  });
}

/**
 * Alle Sendungen und das Ende werden beim Start geplant (so steuert ein `FakeClock` den Ablauf mit
 * einem Vorstellen der Uhr). Fehler, wenn eine Runde an kein Ziel ging
 */
function sendRounds(
  ctx: AddonContext,
  socket: Socket,
  packet: Buffer,
  targets: string[],
): Promise<void> {
  const rounds: Promise<boolean>[] = [];
  const send = () => void rounds.push(sendAll(socket, packet, targets));
  send();
  for (let round = 1; round < SENDS; round++) after(ctx, round * SEND_GAP_MS, send);
  return new Promise((resolve, reject) => {
    after(ctx, COLLECT_MS, () => {
      Promise.all(rounds)
        .then((sent) => (sent.every(Boolean) ? resolve() : reject(new Error("send failed"))))
        .catch(reject);
    });
  });
}

/** `true`, wenn das Paket an mindestens ein Ziel ging */
async function sendAll(socket: Socket, packet: Buffer, targets: string[]): Promise<boolean> {
  const results = await Promise.allSettled(targets.map((target) => sendTo(socket, packet, target)));
  return results.some((result) => result.status === "fulfilled");
}

function sendTo(socket: Socket, packet: Buffer, target: string): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.send(packet, TDP_PORT, target, (err) => (err ? reject(err) : resolve()));
  });
}

/** Erstes Label aus Reverse-DNS; ohne Eintrag oder nach 1 s ohne Hostnamen */
async function hostnameOf(ctx: AddonContext, ip: string): Promise<string | undefined> {
  let timer: TimerHandle | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = after(ctx, DNS_TIMEOUT_MS, () => resolve(undefined));
  });
  // Kein PTR-Eintrag ist der Normalfall im Heimnetz und kein Fehler der Suche
  const lookup = reverseName(ip).catch(() => undefined);
  const name = await Promise.race([lookup, timeout]);
  timer?.cancel();
  return name?.slice(0, MAX_HOSTNAME);
}

/** E-Mail des zuletzt erfolgreich angemeldeten Kontos (nie das Passwort) */
async function storedEmail(ctx: AddonContext): Promise<string | undefined> {
  try {
    const email = await ctx.kv.get<unknown>(EMAIL_KEY);
    return typeof email === "string" && email.length > 0 ? email : undefined;
  } catch (err) {
    ctx.logger.warn("reading tapo account failed", { error: errorMessage(err) });
    return undefined;
  }
}

/** Wartet `realMs` echte Zeit (im Zeitraffer entsprechend mehr Uhr-Zeit) */
function after(ctx: AddonContext, realMs: number, fn: () => void): TimerHandle {
  return ctx.clock.setTimeout(fn, realMs * ctx.clock.timeScale);
}

function publicKey(): string {
  publicKeyPem ??= generateKeyPairSync("rsa", {
    modulusLength: 1024,
    publicKeyEncoding: { type: "spki", format: "pem" },
  }).publicKey;
  return publicKeyPem;
}
