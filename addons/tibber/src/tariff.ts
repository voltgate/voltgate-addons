// Gerätetyp `tibber-tariff` (tariff.prices@1): fragt stündlich ab, ab 13 Uhr alle 15 min, bis die
// Preise für morgen vorliegen; nach einem Fehler erneut nach 5 min
import {
  changeLog,
  failureLog,
  type ChangeLog,
  type DeviceContext,
  type DeviceHandle,
  type FailureLog,
  type TestResult,
  type TimerHandle,
} from "@voltgate/sdk/worker";
import { TibberApi, TibberError } from "./api.js";
import {
  nextPollMs,
  parsePrices,
  PRICES_QUERY,
  selectHome,
  type Prices,
  type TibberHome,
} from "./prices.js";

/** Als Typ-Alias, damit er zu `SettingValues` passt */
export type TariffConfig = {
  token: string;
  homeId?: string;
  /** Nur für Tests: andere GraphQL-Adresse */
  apiUrl?: string;
};

const RETRY_MS = 5 * 60_000;

export async function fetchPrices(api: TibberApi, homeId?: string): Promise<Prices> {
  const data = await api.query<{ viewer: { homes: TibberHome[] } }>(PRICES_QUERY);
  return parsePrices(selectHome(data.viewer.homes, homeId || undefined));
}

export function apiOf(config: { token: string; apiUrl?: string }): TibberApi {
  return new TibberApi({ token: config.token, url: config.apiUrl || undefined });
}

export function tariffDevice(ctx: DeviceContext, config: TariffConfig): DeviceHandle {
  const api = apiOf(config);
  const poller = new TariffPoller(ctx, () => fetchPrices(api, config.homeId));
  return {
    start: () => poller.start(),
    stop: () => poller.stop(),
    test: () => testTariff(() => fetchPrices(api, config.homeId)),
  };
}

class TariffPoller {
  private timer: TimerHandle | null = null;
  private stopped = false;
  private readonly failures: FailureLog;
  private readonly changes: ChangeLog;

  constructor(
    private readonly ctx: DeviceContext,
    private readonly load: () => Promise<Prices>,
  ) {
    this.failures = failureLog(ctx.logger, "tibber prices failed", "tibber prices available again");
    this.changes = changeLog(ctx.logger);
  }

  start(): void {
    void this.run();
  }

  stop(): void {
    this.stopped = true;
    this.timer?.cancel();
  }

  /** Fehlergrenze jeder Abfrage */
  private async run(): Promise<void> {
    let delay = RETRY_MS;
    try {
      const prices = await this.load();
      this.ctx.publish("tariff.prices@1", { slots: prices.slots, currency: prices.currency });
      this.ctx.status("ok");
      this.failures.recovered();
      delay = nextPollMs(this.ctx.clock.now(), prices);
      this.loaded(prices, delay);
    } catch (err) {
      this.report(err instanceof Error ? err.message : String(err));
    }
    if (!this.stopped) this.timer = this.ctx.clock.setTimeout(() => void this.run(), delay);
  }

  private report(message: string): void {
    this.failures.failed(message);
    this.ctx.status("error", message.slice(0, 500));
  }

  /** Nur bei neuen Preisen (andere Zahl der Slots, morgen da): stündlich gleiche Preise schweigen */
  private loaded(prices: Prices, delay: number): void {
    const { slots, hasTomorrow } = prices;
    const nextPoll = new Date(this.ctx.clock.now() + delay).toISOString();
    const fields = { slots: slots.length, hasTomorrow, nextPoll };
    this.changes.debug("tibber prices loaded", fields, { state: [slots[0]?.start, slots.length] });
  }
}

async function testTariff(load: () => Promise<Prices>): Promise<TestResult> {
  try {
    const prices = await load();
    const params = { today: prices.slots.length, currency: prices.currency };
    const key = prices.hasTomorrow ? "tibber.test.pricesTomorrow" : "tibber.test.prices";
    return { ok: true, message: { key, params } };
  } catch (err) {
    return failed(err);
  }
}

export function failed(err: unknown): TestResult {
  const key = err instanceof TibberError && err.kind === "auth" ? "auth" : "failed";
  const error = err instanceof Error ? err.message : String(err);
  return { ok: false, message: { key: `tibber.test.${key}`, params: { error } } };
}
