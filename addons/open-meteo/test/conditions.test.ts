import { describe, expect, it } from "vitest";
import { conditionOf } from "../src/conditions.js";

describe("conditionOf", () => {
  it.each([
    [0, "clear"],
    [1, "mostly-clear"],
    [2, "partly-cloudy"],
    [3, "overcast"],
    [45, "fog"],
    [48, "fog"],
    [51, "drizzle"],
    [57, "drizzle"],
    [61, "rain"],
    [67, "rain"],
    [71, "snow"],
    [77, "snow"],
    [80, "showers"],
    [82, "showers"],
    [85, "snow"],
    [86, "snow"],
    [95, "thunderstorm"],
    [99, "thunderstorm"],
  ] as const)("Code %i → %s", (code, condition) => {
    expect(conditionOf(code)).toBe(condition);
  });

  it.each([4, 44, 46, 50, 58, 70, 78, 83, 87, 94, 100, -1, 1.5, null])(
    "unbekannter Code %s → null",
    (code) => {
      expect(conditionOf(code)).toBeNull();
    },
  );
});
