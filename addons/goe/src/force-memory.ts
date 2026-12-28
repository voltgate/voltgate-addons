// Gemerkte Vorgabe `frc` einer Wallbox: Fällt `frc` auf Neutral, entscheidet `onNeutral`, ob das Addon
// sie wiederherstellt oder das Neutral als Bedienung gilt. Die Vorgabe gilt nur für die Wallbox mit
// derselben Seriennummer (`sse`), nicht für die Adresse. Laut go-eCharger-API-v2 #117 fällt `frc` beim
// Abstecken, nach einem Neustart und vereinzelt auch mit angestecktem Auto von selbst auf 0.
import type { AddonKv, Logger } from "@voltgate/sdk/worker";
import type { GoeStatus } from "./client.js";
import { CAR_IDLE, FORCE_OFF, FORCE_ON, serialOf } from "./readings.js";

/** So lange nach einer Wiederherstellung mit Auto gilt ein erneutes Neutral als Bedienung */
export const NEUTRAL_ACCEPT_MS = 10 * 60_000;

/** `noCounter`: Ohne `rbc` ist ein Neustart nicht erkennbar, im Zweifel wiederherstellen */
export type RestoreCause = "unplugged" | "reboot" | "noCounter" | "neutral";

/** `restore` = `frc`, das zurückgeschrieben wird; `accept` = Neutral bleibt */
export type Outcome = { restore: number; cause: RestoreCause } | "accept" | "none";

/** Gespeichert im KV unter `frc.<id>`; Einträge ohne `serial` (bis 1.3.1) gelten nicht */
interface StoredForce {
  serial: string;
  frc: number;
  /** Neustart-Zähler der Wallbox beim Merken; `null`, wenn die Firmware ihn nicht meldet */
  rbc: number | null;
}

/**
 * Zuletzt beobachtetes `frc` ∈ {1, 2} (aus Abfragen und Befehlen, auch nach einer Schaltung in der
 * go-e-App) im Speicher; ins KV nur bei einer Änderung, denn die Abfrage läuft alle 2 s
 */
export class ForceMemory {
  private stored: StoredForce | null = null;
  /** Letzte gelungene Wiederherstellung mit `neutral` */
  private neutralAt: number | null = null;

  private constructor(
    private readonly kv: AddonKv,
    private readonly key: string,
    private readonly logger: Logger,
  ) {}

  static async load(kv: AddonKv, id: string, logger: Logger): Promise<ForceMemory> {
    const memory = new ForceMemory(kv, `frc.${id}`, logger);
    memory.stored = validEntry(await kv.get<Partial<StoredForce>>(memory.key));
    return memory;
  }

  /** Entscheidet bei `frc` = 0, ohne auf die Wallbox zuzugreifen */
  async onNeutral(status: GoeStatus, now: number): Promise<Outcome> {
    const { stored } = this;
    if (!stored) return "none";
    if (serialOf(status) !== stored.serial) {
      // Ohne Seriennummer in der Antwort ist nur unklar, welche Wallbox antwortet
      if (serialOf(status) !== null) await this.forget();
      return "none";
    }
    const cause = this.causeOf(status, stored, now);
    if (cause) return { restore: stored.frc, cause };
    await this.forget();
    return "accept";
  }

  /** `null`: zweites Neutral mit Auto binnen `NEUTRAL_ACCEPT_MS`, also eine Bedienung */
  private causeOf(status: GoeStatus, stored: StoredForce, now: number): RestoreCause | null {
    if (status.car === CAR_IDLE) return "unplugged";
    const rbc = rebootsOf(status);
    if (rbc === null || stored.rbc === null) return "noCounter";
    if (rbc !== stored.rbc) return "reboot";
    const recent = this.neutralAt !== null && now - this.neutralAt < NEUTRAL_ACCEPT_MS;
    return recent ? null : "neutral";
  }

  /** Erst aufrufen, wenn die Wallbox nach dem Zurückschreiben wieder `frc` ≠ 0 meldet */
  restored(cause: RestoreCause, now: number): void {
    if (cause === "neutral") this.neutralAt = now;
  }

  /** `status`: Wallbox, zu der `frc` gehört; `source`: woher der Wert kommt */
  async remember(frc: unknown, status: GoeStatus, source: "poll" | "command"): Promise<void> {
    const serial = serialOf(status);
    if (!isForced(frc) || serial === null) return;
    if (source === "command") this.neutralAt = null;
    const next: StoredForce = { serial, frc, rbc: rebootsOf(status) };
    const before = this.stored;
    if (before && sameEntry(before, next)) return;
    this.stored = next;
    if (before?.frc !== frc) this.logger.debug("goe force remembered", { frc, source });
    await this.kv.set(this.key, next);
  }

  private async forget(): Promise<void> {
    this.stored = null;
    this.neutralAt = null;
    await this.kv.delete(this.key);
  }
}

function validEntry(entry: Partial<StoredForce> | null | undefined): StoredForce | null {
  if (typeof entry?.serial !== "string" || !isForced(entry.frc)) return null;
  return { serial: entry.serial, frc: entry.frc, rbc: entry.rbc ?? null };
}

function sameEntry(a: StoredForce, b: StoredForce): boolean {
  return a.serial === b.serial && a.frc === b.frc && a.rbc === b.rbc;
}

/** Neustart-Zähler `rbc` (`reboot_counter`) oder `null` */
function rebootsOf(status: GoeStatus): number | null {
  return typeof status.rbc === "number" ? status.rbc : null;
}

function isForced(frc: unknown): frc is number {
  return frc === FORCE_OFF || frc === FORCE_ON;
}
