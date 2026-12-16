import { describe, expect, it } from "vitest";
import { ASPECT_RATIO_BEST_FOR, RESOLUTION_HINT } from "@/lib/video-display";
import { VIDEO_ASPECT_RATIOS, VIDEO_RESOLUTIONS } from "@/lib/validations/video";

describe("format and resolution notes for clients", () => {
  it("every format and resolution on offer has one", () => {
    for (const r of VIDEO_ASPECT_RATIOS) expect(ASPECT_RATIO_BEST_FOR[r]).toBeTruthy();
    for (const r of [...VIDEO_RESOLUTIONS, "default"]) expect(RESOLUTION_HINT[r]).toBeTruthy();
  });

  it("are plain text without em dashes", () => {
    for (const text of [...Object.values(ASPECT_RATIO_BEST_FOR), ...Object.values(RESOLUTION_HINT)]) {
      expect(text).not.toMatch(/—/);
    }
  });
});
