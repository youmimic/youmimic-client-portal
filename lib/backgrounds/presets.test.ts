import { describe, expect, it } from "vitest";
import {
  BACKGROUND_PRESETS,
  backgroundAdjustSchema,
  DEFAULT_ADJUST,
  isDefaultAdjust,
  matchingPreset,
  normalizeAdjust,
} from "@/lib/backgrounds/adjust";

describe("background presets", () => {
  it("are all valid settings with unique ids", () => {
    for (const p of BACKGROUND_PRESETS) expect(backgroundAdjustSchema.safeParse(p.values).success).toBe(true);
    expect(new Set(BACKGROUND_PRESETS.map((p) => p.id)).size).toBe(BACKGROUND_PRESETS.length);
  });

  it("start with Original, which is no change at all", () => {
    expect(BACKGROUND_PRESETS[0].id).toBe("original");
    expect(isDefaultAdjust(BACKGROUND_PRESETS[0].values)).toBe(true);
    expect(matchingPreset(DEFAULT_ADJUST)).toBe("original");
  });

  it("recognise a preset, and call anything else customised", () => {
    const subtle = BACKGROUND_PRESETS.find((p) => p.id === "subtle")!.values;
    expect(matchingPreset(subtle)).toBe("subtle");
    expect(matchingPreset({ ...subtle, blur: 3 })).toBeNull();
  });

  it("keep the zoom and position when applied", () => {
    const zoomed = { ...DEFAULT_ADJUST, zoom: 160, focusX: 20, focusY: 80 };
    const darker = BACKGROUND_PRESETS.find((p) => p.id === "darker")!.values;
    const applied = normalizeAdjust({ ...zoomed, ...darker });
    expect(applied).toEqual({ ...darker, zoom: 160, focusX: 20, focusY: 80 });
    expect(matchingPreset(applied)).toBe("darker");
  });
});
