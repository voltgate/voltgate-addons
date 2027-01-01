// Fortschritt des Umstiegs im KV: Installationsart von evcc und Bestätigungen des Nutzers. Alles andere
// leitet die Seite aus der Core-API ab (siehe steps.ts).
import { HttpError, type AddonContext } from "@voltgate/sdk/worker";
import {
  CONFIRMATIONS,
  INSTALLS,
  type Confirmation,
  type Install,
  type Progress,
  type ProgressInfo,
} from "./types.js";

const PROGRESS_KEY = "progress";

type Change = { install: Install } | { step: Confirmation; done: boolean };

export class ProgressStore {
  private progress: Progress = { install: "package", confirmed: {} };

  constructor(private readonly ctx: AddonContext) {}

  async restore(): Promise<void> {
    this.progress = storedProgress(await this.ctx.kv.get(PROGRESS_KEY));
  }

  info(): ProgressInfo {
    return { ...structuredClone(this.progress), now: this.ctx.clock.now() };
  }

  /** `{ install }` oder `{ step, done }`; sonst 422 `invalid-progress` */
  async change(body: unknown): Promise<ProgressInfo> {
    const change = changeOf(body);
    if ("install" in change) return this.save({ ...this.progress, install: change.install });
    const { step, done } = change;
    this.ctx.logger.info("migration step confirmed", { step, done });
    const confirmed = { ...this.progress.confirmed };
    if (done) confirmed[step] = this.ctx.clock.now();
    else delete confirmed[step];
    return this.save({ ...this.progress, confirmed });
  }

  /** Bestätigungen aus `{ steps }` löschen, ohne Angabe alle; die Installationsart bleibt */
  async reset(body: unknown): Promise<ProgressInfo> {
    const steps = resetOf(body);
    const kept = Object.entries(this.progress.confirmed).filter(
      ([step]) => !steps.includes(step as Confirmation),
    );
    this.ctx.logger.info("migration progress reset");
    return this.save({ ...this.progress, confirmed: Object.fromEntries(kept) });
  }

  /** Erst im Speicher, damit gleichzeitige Anfragen aufeinander aufbauen */
  private async save(progress: Progress): Promise<ProgressInfo> {
    this.progress = progress;
    await this.ctx.kv.set(PROGRESS_KEY, progress);
    return this.info();
  }
}

type Fields = Record<string, unknown>;

const fieldsOf = (value: unknown): Fields =>
  typeof value === "object" && value !== null ? (value as Fields) : {};
const isInstall = (value: unknown): value is Install => INSTALLS.includes(value as Install);
const isConfirmation = (value: unknown): value is Confirmation =>
  CONFIRMATIONS.includes(value as Confirmation);

/** Stand aus dem KV; unbekannte Werte (ältere oder neuere Version) werden verworfen */
function storedProgress(value: unknown): Progress {
  const { install, confirmed } = fieldsOf(value);
  const known = Object.entries(fieldsOf(confirmed)).filter(
    ([step, at]) => isConfirmation(step) && Number.isFinite(at),
  );
  return {
    install: isInstall(install) ? install : "package",
    confirmed: Object.fromEntries(known),
  };
}

function invalid(message: string): HttpError {
  return new HttpError(422, "invalid-progress", message);
}

function changeOf(body: unknown): Change {
  const { install, step, done } = fieldsOf(body);
  if (isInstall(install) && step === undefined) return { install };
  if (isConfirmation(step) && typeof done === "boolean" && install === undefined)
    return { step, done };
  throw invalid("Body needs { install } or { step, done }");
}

function resetOf(body: unknown): readonly Confirmation[] {
  const { steps } = fieldsOf(body);
  if (steps === undefined) return CONFIRMATIONS;
  if (Array.isArray(steps) && steps.every(isConfirmation)) return steps;
  throw invalid("steps needs to be a list of confirmations");
}
