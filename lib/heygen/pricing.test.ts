import { describe, expect, it } from "vitest";
import { estimatedCostCents, ENGINE_RATE_USD_PER_SECOND, AVATAR_III_4K_RATE_USD_PER_SECOND } from "@/lib/heygen/pricing";
import { VideoEngine } from "@/app/generated/prisma/enums";

// Rates re-measured 2026-12-05 from HeyGen's request log (see pricing.ts).
describe("estimatedCostCents", () => {
  it("computes cost for Avatar III at its measured rate", () => {
    // $0.0104/sec x 10s = $0.104 -> 10 cents
    expect(estimatedCostCents(VideoEngine.AVATAR_III, 10)).toBe(10);
  });

  it("computes cost for Avatar IV and V at their measured rates", () => {
    expect(estimatedCostCents(VideoEngine.AVATAR_IV, 10)).toBe(83);
    expect(estimatedCostCents(VideoEngine.AVATAR_V, 10)).toBe(120);
  });

  it("computes cost for Avatar 6 and Avatar 6 Turbo", () => {
    expect(estimatedCostCents(VideoEngine.AVATAR_6, 10)).toBe(100);
    expect(estimatedCostCents(VideoEngine.AVATAR_6_TURBO, 10)).toBe(50);
  });

  it("handles fractional durations (matches HeyGen's real duration field, e.g. 4.91102s)", () => {
    // 4.91102 * 0.0833 = 0.409... -> 41 cents
    expect(estimatedCostCents(VideoEngine.AVATAR_IV, 4.91102)).toBe(41);
  });

  it("returns 0 for zero duration", () => {
    expect(estimatedCostCents(VideoEngine.AVATAR_III, 0)).toBe(0);
  });

  it("orders the engines by cost: III < 6 Turbo < IV < 6 < V", () => {
    const r = ENGINE_RATE_USD_PER_SECOND;
    expect(r.AVATAR_III).toBeLessThan(r.AVATAR_6_TURBO);
    expect(r.AVATAR_6_TURBO).toBeLessThan(r.AVATAR_IV);
    expect(r.AVATAR_IV).toBeLessThan(r.AVATAR_6);
    expect(r.AVATAR_6).toBeLessThan(r.AVATAR_V);
  });

  it("charges the 4K rate only for Avatar III with resolution 4k", () => {
    // 0.0277/sec x 10s = 0.277 -> 28 cents (rounded)
    expect(estimatedCostCents(VideoEngine.AVATAR_III, 10, "4k")).toBe(28);
  });

  it("falls back to the standard Avatar III rate for any other resolution", () => {
    expect(estimatedCostCents(VideoEngine.AVATAR_III, 10, "1080p")).toBe(10);
    expect(estimatedCostCents(VideoEngine.AVATAR_III, 10, null)).toBe(10);
    expect(estimatedCostCents(VideoEngine.AVATAR_III, 10)).toBe(10);
  });

  it("never applies the 4K rate to other engines, even if resolution is somehow \"4k\"", () => {
    expect(estimatedCostCents(VideoEngine.AVATAR_IV, 10, "4k")).toBe(83);
    expect(estimatedCostCents(VideoEngine.AVATAR_V, 10, "4k")).toBe(120);
    expect(estimatedCostCents(VideoEngine.AVATAR_6, 10, "4k")).toBe(100);
  });

  it("4K is pricier per second than standard resolution on the same engine", () => {
    expect(AVATAR_III_4K_RATE_USD_PER_SECOND).toBeGreaterThan(ENGINE_RATE_USD_PER_SECOND.AVATAR_III);
  });
});
