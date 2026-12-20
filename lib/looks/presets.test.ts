import { describe, expect, it } from "vitest";
import { LOOK_PRESETS, LOOK_PROMPT_MAX, findPreset, isPresetShown, visiblePresets } from "@/lib/looks/presets";
import { aiLookLimitsFor } from "@/lib/pricing/plans";

describe("look presets", () => {
  it("lists the Aussie Christmas styles first on the Australian site, after the classic one elsewhere", () => {
    const day = new Date("2026-12-20T00:00:00Z");
    const christmasKeys = (market: "AU" | "CA") =>
      visiblePresets(day, market)
        .filter((p) => p.key.startsWith("christmas-"))
        .map((p) => p.key);
    expect(christmasKeys("AU")).toEqual(["christmas-au-polished", "christmas-au-relaxed", "christmas-2026"]);
    expect(christmasKeys("CA")).toEqual(["christmas-2026", "christmas-au-polished", "christmas-au-relaxed"]);
    expect(visiblePresets(day, "AU")[3].tag).toBeUndefined();
    expect(visiblePresets(new Date("2027-01-08T00:00:00Z")).some((p) => p.key.startsWith("christmas-"))).toBe(false);
  });

  it("keeps every style description within the limit", () => {
    for (const p of LOOK_PRESETS) expect(p.prompt.length).toBeLessThanOrEqual(LOOK_PROMPT_MAX);
  });

  it("puts the Christmas style first during December and the first week of January", () => {
    for (const day of ["2026-12-20T05:00:00Z", "2027-01-07T23:00:00Z"]) {
      const list = visiblePresets(new Date(day), "CA");
      expect(list[0].key).toBe("christmas-2026");
      expect(list[0].tag).toBe("For Christmas");
    }
  });

  it("drops the Christmas style after 7 January and before December", () => {
    const christmas = findPreset("christmas-2026")!;
    expect(isPresetShown(christmas, new Date("2027-01-08T00:00:00Z"))).toBe(false);
    expect(isPresetShown(christmas, new Date("2026-11-30T23:00:00Z"))).toBe(false);
    expect(visiblePresets(new Date("2027-02-01T00:00:00Z")).some((p) => p.key === "christmas-2026")).toBe(false);
  });

  it("has unique keys and descriptions that fit the limit, with no em dashes or provider names", () => {
    expect(new Set(LOOK_PRESETS.map((p) => p.key)).size).toBe(LOOK_PRESETS.length);
    for (const p of LOOK_PRESETS) {
      expect(p.prompt.length).toBeLessThanOrEqual(LOOK_PROMPT_MAX);
      expect(`${p.name} ${p.blurb} ${p.prompt}`).not.toMatch(/—|heygen/i);
    }
  });
});

describe("AI look limits by plan", () => {
  it("matches the owner's numbers (kept at once / made per month, per avatar)", () => {
    expect(aiLookLimitsFor("SMALL_BUSINESS")).toEqual({ kept: 2, perMonth: 4 });
    expect(aiLookLimitsFor("MID_MARKET")).toEqual({ kept: 5, perMonth: 10 });
    expect(aiLookLimitsFor("ENTERPRISE")).toEqual({ kept: 20, perMonth: 40 });
    expect(aiLookLimitsFor("LEGACY")).toEqual({ kept: 20, perMonth: 40 });
    expect(aiLookLimitsFor("CREATOR")).toEqual({ kept: 2, perMonth: 4 });
  });

  it("gives nothing without a paying plan", () => {
    expect(aiLookLimitsFor("FREE")).toEqual({ kept: 0, perMonth: 0 });
    expect(aiLookLimitsFor(null)).toEqual({ kept: 0, perMonth: 0 });
  });
});
