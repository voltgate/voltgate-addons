// Anmeldung am LG ESS (`PUT /v1/user/setting/login`) und Aufrufe mit `auth_key`. HTTP 405 heißt
// „Sitzung abgelaufen“: neu anmelden und einmal wiederholen. Nach einer gescheiterten Anmeldung
// wartet die nächste mit Backoff (2 s, 4 s … 60 s), damit das ESS nicht gesperrt wird
import { EssError, type EssHttp } from "./http.js";

export const LOGIN_PATH = "/v1/user/setting/login";
const SESSION_EXPIRED = 405;
const MAX_BACKOFF_MS = 60_000;

export class EssSession {
  private authKey: string | null = null;
  private failures = 0;
  private blockedUntil = 0;
  private login: Promise<string> | null = null;

  constructor(
    private readonly http: EssHttp,
    private readonly password: string,
    private readonly now: () => number,
  ) {}

  /** Aufruf mit `auth_key` im Body; bei 405 einmal neu anmelden */
  async call(method: "PUT" | "POST", path: string, body: Record<string, unknown> = {}) {
    let response = await this.http.send(method, path, { auth_key: await this.key(), ...body });
    if (response.status === SESSION_EXPIRED) {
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
    const wait = this.blockedUntil - this.now();
    if (wait > 0) throw new EssError("auth", `Login paused for ${Math.ceil(wait / 1000)} s`);
    try {
      const response = await this.http.send("PUT", LOGIN_PATH, { password: this.password });
      this.authKey = authKeyOf(response.status, response.body);
      this.failures = 0;
      return this.authKey;
    } catch (err) {
      this.failures++;
      this.blockedUntil = this.now() + Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.failures);
      throw err;
    }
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
