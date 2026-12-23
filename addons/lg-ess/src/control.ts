// battery.control@1 über die Einstellungen der Batterie (Reserve `backup_soc`, Netzladen
// `autocharge`), immer mit festen Zielwerten. Der gemeldete Modus kommt vom Gerät (`modeOf`), nie aus
// dem Addon. Nach `hold` entlädt manche Firmware nicht mehr; deshalb weckt `normal` die Batterie erst
// 10 s lang mit 100 % und Netzladen (wie evcc `lgpcs`). Das Ziel dieser Phase steht im KV, damit ein
// Neustart es schreibt, statt das ESS auf 100 % stehen zu lassen
import type { AddonKv, Clock, Logger } from "@voltgate/sdk/worker";
import type { BatterySettings } from "./readings.js";

export type BatteryMode = "normal" | "hold" | "charge";

export const BATTERY_MODES: readonly BatteryMode[] = ["normal", "hold", "charge"];
export const WAKE_UP_MS = 10_000;

export interface SocLimits {
  minSoc: number;
  maxSoc: number;
}

/** Was das Addon schreibt; der Backup-Modus bleibt immer an */
export interface BatteryTarget {
  backupSoc: number;
  autocharge: boolean;
}

const WAKE_UP: BatteryTarget = { backupSoc: 100, autocharge: true };

/** Grenzen aus der Konfiguration; die Standardwerte stehen nur hier */
export function limitsOf(config: { minSoc?: number; maxSoc?: number }): SocLimits {
  return { minSoc: config.minSoc ?? 20, maxSoc: config.maxSoc ?? 95 };
}

/** `charge` und `hold` brauchen `minSoc < maxSoc`, sonst lädt `charge` unter die Reserve */
export function validLimits({ minSoc, maxSoc }: SocLimits): boolean {
  return minSoc < maxSoc;
}

/** Nur `charge` lädt aus dem Netz; `hold` hält mindestens `minSoc + 1`, damit es nicht wie `normal` aussieht */
export function targetOf(mode: BatteryMode, soc: number, limits: SocLimits): BatteryTarget {
  if (mode === "charge") return { backupSoc: limits.maxSoc, autocharge: true };
  if (mode === "normal") return { backupSoc: limits.minSoc, autocharge: false };
  const backupSoc = Math.min(Math.max(Math.round(soc) + 1, limits.minSoc + 1), 100);
  return { backupSoc, autocharge: false };
}

/** Modus aus den Einstellungen des ESS (auch nach einer Änderung in der LG-App) */
export function modeOf(settings: BatterySettings, limits: SocLimits): BatteryMode {
  if (settings.autocharge) return "charge";
  if (!settings.backup || settings.backupSoc <= limits.minSoc) return "normal";
  return "hold";
}

/** KV-Schlüssel des Ziels nach dem Aufwecken */
export function wakeKey(deviceId: string): string {
  return `wake.${deviceId}`;
}

export interface ControlDeps {
  write(target: BatteryTarget): Promise<void>;
  /** Einstellungen sofort zurücklesen und den Modus melden */
  refresh(): Promise<void>;
  kv: AddonKv;
  /** `wakeKey(id)` */
  key: string;
  clock: Clock;
  logger: Logger;
}

export class BatteryControl {
  /** Ziel nach dem Aufwecken, solange der Timer läuft */
  private pending: BatteryTarget | null = null;
  private timer: { cancel(): void } | null = null;
  private finishing: Promise<void> | null = null;

  constructor(
    private readonly deps: ControlDeps,
    private readonly limits: SocLimits,
  ) {}

  /** `current`: zuletzt gelesene Einstellungen; aus `hold` nach `normal` wird erst geweckt */
  async set(mode: BatteryMode, soc: number, current: BatterySettings): Promise<void> {
    if (mode === "normal" && this.pending)
      return this.logMode(mode, "skip-during-wake-up", this.pending);
    await this.cancelWakeUp();
    const target = targetOf(mode, soc, this.limits);
    if (mode === "normal" && modeOf(current, this.limits) === "hold") {
      this.logMode(mode, "wake-up", target);
      return this.wakeUp(target);
    }
    this.logMode(mode, "write", target);
    await this.deps.write(target);
    await this.deps.kv.delete(this.deps.key);
  }

  /** Wie der Modus übersetzt wird: schreiben, erst aufwecken oder während des Aufweckens nichts tun */
  private logMode(mode: BatteryMode, path: string, target: BatteryTarget): void {
    this.deps.logger.debug("lg battery mode", { mode, path, ...target });
  }

  /** Beim Start: ein gesichertes Ziel (Neustart während des Aufweckens) sofort schreiben */
  async resume(): Promise<void> {
    const saved = await this.deps.kv.get<unknown>(this.deps.key);
    if (saved === undefined) return;
    if (isTarget(saved)) {
      await this.deps.write(saved);
      this.deps.logger.info("battery wake-up finished after restart", { ...saved });
    }
    await this.deps.kv.delete(this.deps.key);
  }

  /** Beim Stoppen ein laufendes Aufwecken beenden und auf das Schreiben warten */
  async stop(): Promise<void> {
    if (this.pending) await this.finish(false);
    else await this.finishing;
  }

  private async wakeUp(target: BatteryTarget): Promise<void> {
    await this.deps.kv.set(this.deps.key, target);
    await this.deps.write(WAKE_UP);
    this.deps.logger.debug("lg battery wake-up started");
    this.pending = target;
    this.timer = this.deps.clock.setTimeout(() => void this.finish(true), WAKE_UP_MS);
  }

  /** Ein neuer Modus ersetzt das Aufwecken; ein laufendes Schreiben endet vorher */
  private async cancelWakeUp(): Promise<void> {
    this.timer?.cancel();
    this.timer = null;
    this.pending = null;
    await this.finishing;
  }

  /** Ziel schreiben, Schlüssel löschen, zurücklesen; Fehler nur loggen (die Abfrage meldet `charge`) */
  private finish(report: boolean): Promise<void> {
    const target = this.pending;
    this.timer?.cancel();
    this.timer = null;
    this.pending = null;
    if (!target) return this.finishing ?? Promise.resolve();
    this.finishing = this.writeTarget(target, report).finally(() => (this.finishing = null));
    return this.finishing;
  }

  private async writeTarget(target: BatteryTarget, report: boolean): Promise<void> {
    try {
      await this.deps.write(target);
      this.deps.logger.debug("lg battery wake-up finished", { ...target });
      await this.deps.kv.delete(this.deps.key);
      if (report) await this.deps.refresh();
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.deps.logger.warn("battery wake-up reset failed", { error });
    }
  }
}

function isTarget(value: unknown): value is BatteryTarget {
  const target = value as Partial<BatteryTarget> | null;
  return (
    typeof target?.backupSoc === "number" &&
    Number.isInteger(target.backupSoc) &&
    target.backupSoc >= 0 &&
    target.backupSoc <= 100 &&
    typeof target.autocharge === "boolean"
  );
}
