import { describe, expect, it } from "vitest";
import { estimatedProgressPercent, expectedRenderSeconds } from "@/lib/video-display";

describe("estimated render progress", () => {
  it("starts low, is about 75% at the expected time, and never passes 95% on its own", () => {
    expect(estimatedProgressPercent(0, 150)).toBe(3);
    expect(estimatedProgressPercent(150, 150)).toBe(75);
    expect(estimatedProgressPercent(150 * 10, 150)).toBe(94);
    expect(estimatedProgressPercent(10 ** 9, 150)).toBeLessThanOrEqual(95);
  });

  it("only ever goes up as time passes", () => {
    let last = 0;
    for (let t = 0; t <= 1200; t += 5) {
      const p = estimatedProgressPercent(t, 160);
      expect(p).toBeGreaterThanOrEqual(last);
      last = p;
    }
  });

  it("copes with odd inputs", () => {
    expect(estimatedProgressPercent(-30, 150)).toBe(3);
    expect(estimatedProgressPercent(100, 0)).toBe(3);
  });

  it("expects longer renders for longer scripts, slower engines and 4K", () => {
    const short = expectedRenderSeconds("Hello there.", "AVATAR_III");
    const long = expectedRenderSeconds("word ".repeat(300), "AVATAR_III");
    expect(short).toBeGreaterThanOrEqual(135);
    expect(short).toBeLessThan(160);
    expect(long).toBeGreaterThan(short);
    expect(expectedRenderSeconds("Hello there.", "AVATAR_IV")).toBeGreaterThan(short * 2);
    expect(expectedRenderSeconds("Hello there.", "AVATAR_III", "4k")).toBeGreaterThan(short);
  });
});
