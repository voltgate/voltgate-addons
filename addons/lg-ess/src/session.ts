// Anmeldung am LG ESS (`PUT /v1/user/setting/login`) und Aufrufe mit `auth_key`. HTTP 405 heißt
// „Sitzung abgelaufen“: neu anmelden und einmal wiederholen. Nach einer gescheiterten Anmeldung
// wartet die nächste mit Backoff (2 s, 4 s … 60 s), damit das ESS nicht gesperrt wird. Nie
// `password` oder `auth_key` loggen
import type { Logger } from "@voltgate/sdk/worker";
import { EssError, type EssHttp } from "./http.js";

export const LOGIN_PATH = "/v1/user/setting/login";
const SESSION_EXPIRED = 405;
const MAX_BACKOFF_MS = 60_000;

export interface SessionOptions {
  password: string;
  now: () => number;
  logger: Logger;
}

export class EssSession {
  private authKey: string | null = null;
  private failures = 0;
  private blockedUntil = 0;
  private login: Promise<string> | null = null;

  constructor(
    private readonly http: EssHttp,
    private readonly opts: SessionOptions,
  ) {}

  /** Aufruf mit `auth_key` im Body; bei 405 einmal neu anmelden */
  async call(method: "PUT" | "POST", path: string, body: Record<string, unknown> = {}) {
    let response = await this.http.send(method, path, { auth_key: await this.key(), ...body });
    if (response.status === SESSION_EXPIRED) {
      this.opts.logger.debug("lg ess session expired", { path });
      this.authKey = null;
      response = await this.http.send(method, path, { auth_key: await this.key(), ...body });
    }
    if (response.status !== 200) throw httpError(path, response.status, response.body);
    return response.body;
  }

  private async key(): Promise<string> {
    if (this.authKey) return this.authKey;
    this.login ??= this.signIn().finally(() => (this.login = null));
    return this.login;
  }

  private async signIn(): Promise<string> {
    const wait = this.blockedUntil - this.opts.now();
    if (wait > 0) throw new EssError("auth", `Login paused for ${Math.ceil(wait / 1000)} s`);
    try {
      const response = await this.http.send("PUT", LOGIN_PATH, { password: this.opts.password });
      this.authKey = authKeyOf(response.status, response.body);
      this.failures = 0;
      this.opts.logger.debug("lg ess login", { ok: true });
      return this.authKey;
    } catch (err) {
      this.blockAfterFailure();
      throw err;
    }
  }

  private blockAfterFailure(): void {
    this.failures++;
    const retryMs = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.failures);
    this.blockedUntil = this.opts.now() + retryMs;
    this.opts.logger.debug("lg ess login failed", { failures: this.failures, retryMs });
  }
}

function authKeyOf(status: number, body: unknown): string {
  const answer = (body ?? {}) as { status?: unknown; auth_key?: unknown };
  if (status === 200 && answer.status === "success" && typeof answer.auth_key === "string")
    return answer.auth_key;
  const reason = typeof answer.status === "string" ? answer.status : `HTTP ${status}`;
  throw new EssError("auth", `Login failed (${reason})`);
}

function httpError(path: string, status: number, body: unknown): EssError {
  const detail = typeof body === "string" ? body : JSON.stringify(body);
  return new EssError("protocol", `${path}: HTTP ${status} ${detail ?? ""}`.trim());
}
