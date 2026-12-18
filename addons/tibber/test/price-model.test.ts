import { describe, expect, it } from "vitest";
import { cheapestHour, hourlyOf, isCheap, mean, tomorrowMin } from "../src/price-model.js";

const Q = 900_000;
const H = 3_600_000;
const TZ = "Europe/Berlin";
// 2026-12-14 00:00 in Berlin = 2026-12-13 23:00 UTC
const MIDNIGHT = Date.UTC(2026, 11, 13, 23);

function quarters(start: number, prices: number[]) {
  return prices.map((price, i) => ({ start: start + i * Q, end: start + (i + 1) * Q, price }));
}

describe("Modell der Preiskarte", () => {
  it("bildet 24 Stundenmittel in der Zeitzone der Anlage", () => {
    const slots = quarters(MIDNIGHT, [10, 20, 30, 40, ...Array<number>(92).fill(25)]);
    const hourly = hourlyOf(slots, "2026-12-14", TZ);
    expect(hourly).toHaveLength(24);
    expect(hourly[0]).toEqual({ start: MIDNIGHT, end: MIDNIGHT + H, price: 25 });
    expect(hourly[23]?.price).toBe(25);
    // Der Vortag (in UTC derselbe Kalendertag) bleibt leer
    expect(hourlyOf(slots, "2026-12-13", TZ).every((hour) => hour.price === null)).toBe(true);
  });

  it("hat 23 Stunden am Tag der Umstellung auf Sommerzeit", () => {
    expect(hourlyOf([], "2026-03-29", TZ)).toHaveLength(23);
  });

  it("findet die günstigste Stunde ab jetzt, bei Gleichstand die frühere", () => {
    const hourly = [30, 10, 20, 10, null].map((price, i) => ({
      ...{ start: i * H, end: (i + 1) * H },
      price,
    }));
    expect(cheapestHour(hourly, 0)).toBe(1);
    expect(cheapestHour(hourly, 2)).toBe(3);
    expect(cheapestHour(hourly, 4)).toBeNull();
  });

  it("liefert den niedrigsten Preis von morgen nur, wenn es Preise für morgen gibt", () => {
    const today = quarters(MIDNIGHT, Array<number>(96).fill(25));
    const tomorrow = quarters(MIDNIGHT + 24 * H, [12, 4.1, 30]);
    expect(tomorrowMin(today, MIDNIGHT + 10 * H, TZ)).toBeNull();
    expect(tomorrowMin([...today, ...tomorrow], MIDNIGHT + 10 * H, TZ)).toBe(4.1);
  });

  it("nennt Preise unter dem Mittel günstig", () => {
    expect(mean([10, null, 30])).toBe(20);
    expect(isCheap(19, 20)).toBe(true);
    expect(isCheap(20, 20)).toBe(false);
    expect(isCheap(null, 20)).toBe(false);
  });
});
