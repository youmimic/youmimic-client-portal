import { describe, expect, it } from "vitest";
import { bottomCenterY, buildCropComposition, cropFileName, cropRect, outputAspectFor } from "@/lib/video-crop";

const settings = (over: Partial<Parameters<typeof cropRect>[2]> = {}) => ({ shape: "same" as const, zoom: 1, centerX: 0.5, centerY: 0.5, ...over });

describe("cropRect", () => {
  it("keeps the whole video for the same shape at 100%", () => {
    expect(cropRect(1920, 1080, settings())).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
  });

  it("zooming makes the frame smaller, and the frame never leaves the video", () => {
    const r = cropRect(1920, 1080, settings({ zoom: 1.5, centerX: 0, centerY: 1 }));
    expect(r.width).toBeCloseTo(1280);
    expect(r.height).toBeCloseTo(720);
    expect(r.x).toBe(0);
    expect(r.y).toBeCloseTo(360); // pushed back inside: its bottom sits on the video's bottom
  });

  it("cuts a vertical or square frame out of a landscape video at full height", () => {
    const v = cropRect(1920, 1080, settings({ shape: "9:16" }));
    expect(v.height).toBe(1080);
    expect(v.width).toBeCloseTo(607.5);
    expect(v.x).toBeCloseTo((1920 - 607.5) / 2);
    expect(cropRect(1920, 1080, settings({ shape: "1:1" }))).toMatchObject({ width: 1080, height: 1080, x: 420 });
  });

  it("treats odd zoom values safely", () => {
    expect(cropRect(1920, 1080, settings({ zoom: 0.2 })).width).toBe(1920);
    expect(cropRect(1920, 1080, settings({ zoom: 9 })).width).toBeCloseTo(1280);
    expect(cropRect(1920, 1080, settings({ zoom: Number.NaN })).width).toBe(1920);
  });
});

describe("outputAspectFor", () => {
  it("keeps the video's own shape for 'same'", () => {
    expect(outputAspectFor("same", 1920, 1080)).toBe("16:9");
    expect(outputAspectFor("same", 1080, 1920)).toBe("9:16");
    expect(outputAspectFor("same", 720, 720)).toBe("1:1");
    expect(outputAspectFor("same", 1080, 1350)).toBe("4:5");
    expect(outputAspectFor("9:16", 1920, 1080)).toBe("9:16");
  });
});

describe("bottomCenterY ('keep the bottom')", () => {
  it("puts the frame's bottom edge on the video's bottom edge", () => {
    const s = settings({ zoom: 1.07 });
    const r = cropRect(1920, 1080, { ...s, centerY: bottomCenterY(1920, 1080, s) });
    expect(r.y + r.height).toBeCloseTo(1080);
  });
});

describe("buildCropComposition", () => {
  it("matches the Rachel fix: 7% zoom, centred, trims the strip under her (as in the 2026-12-03 render)", () => {
    const { html } = buildCropComposition({ sourceWidth: 1920, sourceHeight: 1080, settings: settings({ zoom: 1.07 }), durationSeconds: 8, file: "assets/source.mp4" });
    // The same numbers as the test render: 2054 x 1156 at -67, -38 (38 px trimmed off the bottom).
    expect(html).toContain("#source { position: absolute; left: -67px; top: -38px; width: 2054px; height: 1156px; object-fit: fill; }");
  });

  it("keeping the bottom lines the frame up with the video's bottom edge", () => {
    const s = settings({ zoom: 1.07 });
    const { html, aspect } = buildCropComposition({
      sourceWidth: 1920,
      sourceHeight: 1080,
      settings: { ...s, centerY: bottomCenterY(1920, 1080, s) },
      durationSeconds: 8.04,
      file: "assets/source.mp4",
    });
    expect(aspect).toBe("16:9");
    expect(html).toContain('data-composition-id="main" data-start="0" data-duration="8.04" data-width="1920" data-height="1080"');
    // 7% bigger, centred across, bottom edges lined up: 2054 x 1156, 67 px off each side, 76 px off the top.
    expect(html).toContain("#source { position: absolute; left: -67px; top: -76px; width: 2054px; height: 1156px; object-fit: fill; }");
    expect(html).toContain('<video id="source" src="assets/source.mp4" data-start="0" data-duration="8.04" data-track-index="0" data-has-audio="true"');
    expect(html).toContain("window.__timelines.main = timeline;");
  });

  it("makes a vertical 1080 x 1920 copy of a landscape video", () => {
    const { html, aspect } = buildCropComposition({ sourceWidth: 1920, sourceHeight: 1080, settings: settings({ shape: "9:16" }), durationSeconds: 5, file: "a.mp4" });
    expect(aspect).toBe("9:16");
    expect(html).toContain('data-width="1080" data-height="1920"');
    // Full height of the video fills 1920 px, so it's scaled by 1920 / 1080.
    expect(html).toContain("width: 3413px; height: 1920px;");
  });
});

describe("cropFileName", () => {
  it("makes a tidy name from the title", () => {
    expect(cropFileName("D2LT - PR: Launch!")).toBe("d2lt---pr-launch-cropped");
    expect(cropFileName("")).toBe("video-cropped");
    expect(cropFileName(null)).toBe("video-cropped");
  });
});
