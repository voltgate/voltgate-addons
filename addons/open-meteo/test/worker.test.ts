// Das Addon im Worker-Harness gegen einen HTTP-Fake: Werte, kein Standort, Fehler 5xx, Timeout
import { createWorkerHarness, waitFor, type WorkerHarness } from "@voltgate/sdk/testing";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { currentUrl, fetchCurrent, OpenMeteoError } from "../src/client.js";
import { startFakeOpenMeteo, type FakeOpenMeteo } from "./fake-open-meteo.js";

const ADDON = resolve(import.meta.dirname, "..");
const FREIBURG = { lat: 47.987312, lon: 7.882941, timezone: "Europe/Berlin" };
let harness: WorkerHarness | undefined;
let fake: FakeOpenMeteo | undefined;

afterEach(async () => {
  await harness?.stop();
  await fake?.close();
  harness = fake = undefined;
});

describe("Open-Meteo im Worker-Harness", () => {
  it("meldet weather@1 mit Quelle und fragt mit gekürzten Koordinaten", async () => {
    fake = await startFakeOpenMeteo();
    harness = await createWorkerHarness(ADDON, { location: FREIBURG });
    const device = await harness.device("open-meteo-weather", { apiUrl: fake.url });
    await waitFor(() => device.values("weather@1").temperature);
    expect(device.values("weather@1")).toEqual({
      ...{ temperature: 16.6, condition: "clear", cloudCover: 3, isDay: true },
      ...{ source: "Open-Meteo", sourceUrl: "https://open-meteo.com/" },
    });
    expect(fake.state.requests[0]).toBe(
      "/v1/forecast?latitude=47.9873&longitude=7.8829&current=temperature_2m%2Cweather_code%2Ccloud_cover%2Cis_day&timezone=UTC",
    );
    expect(harness.problems).toEqual([]);
  });

  it("lässt condition bei unbekanntem Code weg", async () => {
    fake = await startFakeOpenMeteo({
      current: { temperature_2m: -2, weather_code: 44, cloud_cover: 80, is_day: 0 },
    });
    harness = await createWorkerHarness(ADDON, { location: FREIBURG });
    const device = await harness.device("open-meteo-weather", { apiUrl: fake.url });
    await waitFor(() => device.values("weather@1").temperature !== undefined);
    expect(device.values("weather@1")).not.toHaveProperty("condition");
    expect(device.values("weather@1")).toMatchObject({ temperature: -2, isDay: false });
  });

  it("ohne Standort: Status „Standort fehlt“ und keine Abfrage", async () => {
    fake = await startFakeOpenMeteo();
    harness = await createWorkerHarness(ADDON);
    const device = await harness.device("open-meteo-weather", { apiUrl: fake.url });
    await waitFor(() => device.status?.state === "error");
    expect(device.status?.message).toBe("open-meteo.status.noLocation");
    expect(fake.state.requests).toEqual([]);
    const test = await harness.test("open-meteo-weather", { apiUrl: fake.url });
    expect(test).toEqual({ ok: false, message: { key: "open-meteo.status.noLocation" } });
  });

  it("HTTP 503: Fehler mit Status, ohne Koordinaten in Status und Log", async () => {
    fake = await startFakeOpenMeteo({ status: 503 });
    harness = await createWorkerHarness(ADDON, { location: FREIBURG });
    const device = await harness.device("open-meteo-weather", { apiUrl: fake.url });
    await waitFor(() => device.status?.state === "error");
    expect(device.status?.message).toBe("Open-Meteo: HTTP 503");
    expect(harness.logs.join("\n")).not.toMatch(/47\.98|7\.88/);
    const test = await harness.test("open-meteo-weather", { apiUrl: fake.url });
    expect(test).toMatchObject({ ok: false, message: { key: "open-meteo.test.failed" } });
  });

  it("Verbindungstest nennt die Temperatur", async () => {
    fake = await startFakeOpenMeteo();
    harness = await createWorkerHarness(ADDON, { location: FREIBURG });
    expect(await harness.test("open-meteo-weather", { apiUrl: fake.url })).toEqual({
      ok: true,
      message: { key: "open-meteo.test.ok", params: { temperature: 16.6 } },
    });
  });
});

describe("Open-Meteo-Client", () => {
  it("Timeout ohne URL in der Meldung", async () => {
    fake = await startFakeOpenMeteo({ delayMs: 500 });
    const error = await fetchCurrent(fake.url, 47.98, 7.88, 50).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(OpenMeteoError);
    expect((error as Error).message).toBe("Open-Meteo not reachable (timeout)");
  });

  it("nicht erreichbar und unbrauchbare Antwort", async () => {
    const down = await fetchCurrent("http://127.0.0.1:1", 1, 2).catch((err: unknown) => err);
    expect((down as Error).message).toBe("Open-Meteo not reachable (network)");
    fake = await startFakeOpenMeteo({ current: { temperature_2m: "warm" } });
    await expect(fetchCurrent(fake.url, 1, 2)).rejects.toThrow("Open-Meteo: no current weather");
  });

  it("baut die URL ohne doppelten Schrägstrich", () => {
    expect(currentUrl("http://x/", 1, 2)).toMatch(/^http:\/\/x\/v1\/forecast\?latitude=1\.0000/);
  });
});

describe("Open-Meteo: Debug-Log", () => {
  const unknownLines = (h: WorkerHarness) =>
    h.logs.filter((line) => line.includes('msg="open-meteo unknown weather code"'));

  it("loggt einen unbekannten Code einmal, nie die Koordinaten", async () => {
    fake = await startFakeOpenMeteo({
      current: { temperature_2m: -2, weather_code: 44, cloud_cover: 80, is_day: 0 },
    });
    harness = await createWorkerHarness(ADDON, { location: FREIBURG, logLevel: "debug" });
    const device = await harness.device("open-meteo-weather", { apiUrl: fake.url });
    // Erst nach dem Ende einer Abfrage weiterstellen, sonst fällt der nächste Takt aus
    await waitFor(() => device.states.length === 1);
    for (let poll = 2; poll <= 3; poll++) {
      await harness.clock.advanceAsync(15 * 60_000);
      await waitFor(() => device.states.length === poll);
    }
    expect(unknownLines(harness)).toHaveLength(1);
    expect(unknownLines(harness)[0]).toContain(" code=44");
    const log = harness.logs.join("\n");
    for (const coordinate of ["47.98", "7.88"]) expect(log).not.toContain(coordinate);
  });

  it("loggt bekannte Codes nicht", async () => {
    fake = await startFakeOpenMeteo();
    harness = await createWorkerHarness(ADDON, { location: FREIBURG, logLevel: "debug" });
    const device = await harness.device("open-meteo-weather", { apiUrl: fake.url });
    await waitFor(() => device.values("weather@1").temperature);
    expect(unknownLines(harness)).toEqual([]);
  });
});
