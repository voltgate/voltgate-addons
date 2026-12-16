// battery.control@1 über `backup_soc`: `hold` = Ladestand + 1, `charge` = maxSoc (mit
// `autocharge`), `normal` = minSoc. Nach `hold` entlädt manche Firmware nicht mehr; deshalb erst
// 10 s lang `backup_soc` = 100 (weckt die Batterie), dann minSoc (wie evcc `lgpcs`)
import type { Clock, Logger } from "@voltgate/sdk/worker";

export type BatteryMode = "normal" | "hold" | "charge";

export const BATTERY_MODES: readonly BatteryMode[] = ["normal", "hold", "charge"];
export const WAKE_UP_MS = 10_000;
const WAKE_UP_SOC = 100;

export interface SocLimits {
  minSoc: number;
  maxSoc: number;
}

export function targetSoc(mode: BatteryMode, soc: number, limits: SocLimits): number {
  if (mode === "hold") return Math.min(Math.round(soc) + 1, 100);
  return mode === "charge" ? limits.maxSoc : limits.minSoc;
}

interface ControlDeps {
  setBackupSoc(soc: number): Promise<void>;
  clock: Clock;
  logger: Logger;
}

export class BatteryControl {
  private wakeUp: { cancel(): void; finish(): void } | null = null;

  constructor(
    private readonly deps: ControlDeps,
    private readonly limits: SocLimits,
    public mode: BatteryMode = "normal",
  ) {}

  async set(mode: BatteryMode, soc: number): Promise<void> {
    this.wakeUp?.cancel();
    this.wakeUp = null;
    const target = targetSoc(mode, soc, this.limits);
    if (mode === "normal" && this.mode === "hold") {
      await this.deps.setBackupSoc(WAKE_UP_SOC);
      this.scheduleWakeUpEnd(target);
    } else {
      await this.deps.setBackupSoc(target);
    }
    this.mode = mode;
  }

  /** Beim Stoppen die Reserve sofort zurücksetzen, statt bei 100 % stehen zu bleiben */
  stop(): void {
    this.wakeUp?.finish();
    this.wakeUp = null;
  }

  private scheduleWakeUpEnd(target: number): void {
    const finish = () => {
      this.wakeUp?.cancel();
      this.wakeUp = null;
      this.deps.setBackupSoc(target).catch((err: unknown) => {
        const error = err instanceof Error ? err.message : String(err);
        this.deps.logger.warn("battery wake-up reset failed", { error });
      });
    };
    const timer = this.deps.clock.setTimeout(finish, WAKE_UP_MS);
    this.wakeUp = { cancel: () => timer.cancel(), finish };
  }
}
