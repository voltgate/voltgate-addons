// Warteschlange: Ruhezeit, erneuter Versand, Neustart, Verfall, Höchstzahl und Teile einer langen
// Sammelnachricht; weder Ziel noch Text im Log
import { createTestAddonContext, createTestDeviceContext, FakeClock } from "@voltgate/sdk/testing";
import type { DeviceType, SettingValues, VoltgateEvent } from "@voltgate/sdk/worker";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_TEXT_BYTES, splitParts, truncate } from "../src/digest.js";
import type { QueueEntry } from "../src/queue.js";
import addon from "../src/worker.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (time: string) => Date.parse(`2026-01-10T${time}:00+01:00`);
const QUIET = { quietFrom: "22:00", quietTo: "07:00" };

interface Sent {
  event: string;
  title: string;
  message: string;
  data: { items?: { event: string; title: string; message: string; ts: number }[] };
}

let sent: Sent[];
/** Antwort des Empfängers je Anfrage (Nummer ab 0) */
let status: (index: number) => number;
let requests: number;

beforeEach(() => {
  sent = [];
  requests = 0;
  status = () => 200;
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    const code = status(requests++);
    if (code === 200) sent.push(JSON.parse(init.body as string) as Sent);
    return Promise.resolve(new Response("{}", { status: code }));
  });
});
afterEach(async () => {
  await addon.stop?.();
  vi.unstubAllGlobals();
});

type Context = ReturnType<typeof createTestAddonContext>;

/** Startet das Addon; `kv` = Stand vor einem Neustart */
async function start(clock: FakeClock, settings: SettingValues = {}, kv?: Map<string, unknown>) {
  const ctx = createTestAddonContext({
    ...{ clock, settings: { language: "de", ...settings } },
    translate: (_lang, { key, params }) =>
      key === "test.text" ? String(params?.text) : params ? `${key} ${params.count}` : key,
  });
  for (const [key, value] of kv ?? []) ctx.kvData.set(key, value);
  await addon.start?.(ctx);
  return ctx;
}

async function channel(clock: FakeClock, id = "hook", config: SettingValues = {}) {
  const device = createTestDeviceContext({ id, type: "notify-webhook", clock });
  const type = addon.devices?.["notify-webhook"] as DeviceType;
  const handle = await type.create(device, { url: "http://geheim.example/hook", ...config });
  await handle.start?.();
  return { device, handle };
}

const finished = (ts: number, text: string): VoltgateEvent => ({
  ...{ event: "consumer.finished", source: "core", ts, notify: true },
  ...{ text: { key: "test.text", params: { text } }, data: { consumer: "washer" } },
});
const queued = (ctx: Context) => (ctx.kvData.get("queue") ?? []) as QueueEntry[];
const dropped = (ctx: Context, reason: string) =>
  ctx.lines.filter((l) => l.includes("notification dropped") && l.includes(`reason=${reason}`));

/** Prüfungen für `ms` ablaufen lassen, jede bis zum Ende */
async function pass(clock: FakeClock, ms: number, step = MINUTE): Promise<void> {
  for (let done = 0; done < ms; done += step) {
    await clock.advanceAsync(Math.min(step, ms - done));
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe("notify: Ruhezeit", () => {
  it("eine Meldung kommt am Ende der Ruhezeit mit Uhrzeit und eigenem Titel", async () => {
    const clock = new FakeClock(at("06:50"));
    const ctx = await start(clock, QUIET);
    await channel(clock);
    await ctx.deliver(finished(clock.now(), "Waschmaschine fertig"));
    await pass(clock, 9 * MINUTE);
    expect(requests).toBe(0);
    await pass(clock, MINUTE);
    expect(sent).toEqual([
      {
        ...{ event: "consumer.finished", title: "notify.title.finished" },
        ...{ message: "06:50 Waschmaschine fertig", data: { consumer: "washer" } },
      },
    ]);
    expect(queued(ctx)).toEqual([]);
  });

  it("mehrere kommen gesammelt, auch nach einem Neustart in der Ruhezeit", async () => {
    const clock = new FakeClock(at("06:00"));
    const before = await start(clock, QUIET);
    await channel(clock);
    await before.deliver(finished(clock.now(), "Waschmaschine fertig"));
    await pass(clock, 30 * MINUTE);
    await before.deliver(finished(clock.now(), "Wallbox fertig"));
    await addon.stop?.();

    const ctx = await start(clock, QUIET, before.kvData);
    await channel(clock);
    await pass(clock, 30 * MINUTE);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      ...{ event: "notify.digest", title: "notify.digest.title 2" },
      message: "06:00 Waschmaschine fertig\n06:30 Wallbox fertig",
    });
    expect(sent[0]?.data.items?.map(({ event, message, ts }) => ({ event, message, ts }))).toEqual([
      { event: "consumer.finished", message: "Waschmaschine fertig", ts: at("06:00") },
      { event: "consumer.finished", message: "Wallbox fertig", ts: at("06:30") },
    ]);
    expect(queued(ctx)).toEqual([]);
  });

  it("je Kanal eine eigene Sammlung; ohne laufenden Kanal bleibt sie liegen", async () => {
    const clock = new FakeClock(at("06:58"));
    const ctx = await start(clock, QUIET);
    await channel(clock, "a");
    const b = await channel(clock, "b");
    await ctx.deliver(finished(clock.now(), "Trockner fertig"));
    await b.handle.stop?.();
    await pass(clock, 5 * MINUTE);
    expect(sent).toHaveLength(1);
    expect(queued(ctx).map((entry) => entry.channel)).toEqual(["b"]);
    await channel(clock, "b");
    await pass(clock, MINUTE);
    expect(sent).toHaveLength(2);
  });
});

describe("notify: erneuter Versand", () => {
  it("versucht es nach 1, 5, 15 und dann alle 60 min, neue Meldungen warten dahinter", async () => {
    const clock = new FakeClock(at("12:00"));
    const ctx = await start(clock);
    const { device } = await channel(clock);
    status = () => 503;
    await ctx.deliver(finished(clock.now(), "Waschmaschine fertig"));
    expect(requests).toBe(1);
    expect(device.statuses.at(-1)?.state).toBe("error");
    const tries: number[] = [];
    for (let minute = 1; minute <= 145; minute++) {
      const before = requests;
      await pass(clock, MINUTE);
      if (requests > before) tries.push(minute);
    }
    expect(tries).toEqual([1, 6, 21, 81, 141]);

    await ctx.deliver(finished(clock.now(), "Trockner fertig"));
    expect(requests).toBe(6);
    status = () => 200;
    await pass(clock, HOUR);
    expect(sent.map((each) => each.message)).toEqual([
      "12:00 Waschmaschine fertig\n14:25 Trockner fertig",
    ]);
    expect(device.statuses.at(-1)?.state).toBe("ok");
    expect(queued(ctx)).toEqual([]);
  });

  it("loggt den Ausfall einmal und seine Erholung", async () => {
    const clock = new FakeClock(at("12:00"));
    const ctx = await start(clock);
    const { device } = await channel(clock);
    status = (index) => (index < 3 ? 503 : 200);
    await ctx.deliver(finished(clock.now(), "Waschmaschine fertig"));
    await pass(clock, 30 * MINUTE);
    const count = (msg: string) => device.lines.filter((line) => line.includes(msg)).length;
    expect([count("notification failed"), count("notification recovered")]).toEqual([1, 1]);
  });

  it("verfällt 24 h nach dem ersten Versuch", async () => {
    const clock = new FakeClock(at("12:00"));
    const ctx = await start(clock);
    await channel(clock);
    status = () => 503;
    await ctx.deliver(finished(clock.now(), "Waschmaschine fertig"));
    await pass(clock, 24 * HOUR);
    expect(queued(ctx)).toHaveLength(1);
    await pass(clock, MINUTE);
    expect(queued(ctx)).toEqual([]);
    expect(dropped(ctx, "expired")).toHaveLength(1);
  });

  it("verfällt spätestens 48 h nach dem Ereignis, wenn der Kanal nicht läuft", async () => {
    const clock = new FakeClock(at("23:00"));
    const ctx = await start(clock, QUIET);
    const { handle } = await channel(clock);
    await ctx.deliver(finished(clock.now(), "Waschmaschine fertig"));
    await handle.stop?.();
    await pass(clock, 48 * HOUR, HOUR);
    expect(queued(ctx)).toHaveLength(1);
    await pass(clock, MINUTE);
    expect(queued(ctx)).toEqual([]);
  });
});

it("notify: ein Fehler beim Übersetzen lässt die Meldungen in der Warteschlange", async () => {
  const clock = new FakeClock(at("06:58"));
  const ctx = await start(clock, QUIET);
  await channel(clock);
  await ctx.deliver(finished(clock.now(), "Waschmaschine fertig"));
  const translate = vi.spyOn(ctx, "translate").mockRejectedValue(new Error("rpc timeout"));
  await pass(clock, 3 * MINUTE);
  expect(requests).toBe(0);
  expect(queued(ctx)).toHaveLength(1);
  expect(ctx.lines.some((line) => line.includes("notification queue check failed"))).toBe(true);
  translate.mockRestore();
  await pass(clock, MINUTE);
  expect(sent).toHaveLength(1);
});

describe("notify: viele Meldungen", () => {
  const LONG = "ä".repeat(100);

  it("höchstens 200, die älteste fällt weg; in Teilen gesendet, ein Fehler sendet nichts doppelt", async () => {
    const clock = new FakeClock(at("06:55"));
    const ctx = await start(clock, QUIET);
    await channel(clock);
    for (let n = 0; n < 201; n++) await ctx.deliver(finished(clock.now(), `#${n}# ${LONG}`));
    expect(queued(ctx)).toHaveLength(200);
    expect(dropped(ctx, "full")).toHaveLength(1);

    status = (index) => (index === 1 ? 503 : 200);
    await pass(clock, 5 * MINUTE);
    expect(sent).toHaveLength(1);
    expect(queued(ctx).length).toBeLessThan(200);
    await pass(clock, MINUTE);
    const numbers = sent.flatMap((each) =>
      [...each.message.matchAll(/#(\d+)#/g)].map((match) => Number(match[1])),
    );
    expect(numbers).toEqual(Array.from({ length: 200 }, (_, n) => n + 1));
    for (const { message } of sent)
      expect(Buffer.byteLength(message)).toBeLessThanOrEqual(MAX_TEXT_BYTES);
    expect(queued(ctx)).toEqual([]);
  });

  it("kürzt einen einzelnen langen Text, ohne ein Zeichen zu zerteilen", () => {
    expect(truncate("kurz", 10)).toBe("kurz");
    expect(truncate("äää", 5)).toBe("ä…");
    const entry = { event: { event: "x.y", ts: at("12:00"), text: { key: "k" }, data: {} } };
    const item = { entry: entry as unknown as QueueEntry, title: "T", message: "😀".repeat(2000) };
    const [part, ...rest] = splitParts([item], "Europe/Berlin");
    expect(rest).toEqual([]);
    expect(Buffer.byteLength(part?.text ?? "")).toBeLessThanOrEqual(MAX_TEXT_BYTES);
    expect(part?.text).toMatch(/^12:00 (😀)+…$/u);
  });
});

it("notify: weder Ziel noch Text im Log", async () => {
  const clock = new FakeClock(at("06:58"));
  const ctx = await start(clock, QUIET);
  const { device } = await channel(clock);
  await ctx.deliver(finished(clock.now(), "Waschmaschine fertig"));
  await ctx.deliver(finished(clock.now(), "Trockner fertig"));
  status = (index) => (index === 0 ? 503 : 200);
  await pass(clock, 5 * MINUTE);
  expect(sent).toHaveLength(1);
  const log = [...ctx.lines, ...device.lines].join("\n");
  expect(log).toContain(
    'msg="notification queued" event=consumer.finished channel=webhook reason=quiet',
  );
  expect(log).toContain('msg="notifications delivered" channel=webhook count=2');
  for (const secret of ["geheim.example", "Waschmaschine", "Trockner"])
    expect(log).not.toContain(secret);
});
