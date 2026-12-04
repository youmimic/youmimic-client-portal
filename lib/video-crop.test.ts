import { describe, expect, it } from "vitest";
import { bottomCenterY, cropFileName, cropFilter, cropRect, outputAspectFor } from "@/lib/video-crop";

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

describe("cropFilter", () => {
  it("matches the Rachel fix: 7% zoom, centred, trims the strip under her and resizes back to 1080p", () => {
    // The kept part is 1794 x 1010 starting 62 px in and 36 px down; HeyGen's
    // strip (the bottom ~35 px) falls outside it.
    expect(cropFilter(1920, 1080, settings({ zoom: 1.07 }))).toEqual({
      filter: "crop=1794:1010:62:36,scale=1920:1080:flags=lanczos,setsar=1",
      aspect: "16:9",
      width: 1920,
      height: 1080,
    });
  });

  it("keeping the bottom lines the frame up with the video's bottom edge", () => {
    const s = settings({ zoom: 1.07 });
    const { filter } = cropFilter(1920, 1080, { ...s, centerY: bottomCenterY(1920, 1080, s) });
    const [w, h, x, y] = filter.slice(5, filter.indexOf(",")).split(":").map(Number);
    expect([w, h, x]).toEqual([1794, 1010, 62]);
    expect(y + h).toBe(1080);
  });

  it("makes a vertical 1080 x 1920 copy of a landscape video from its full height", () => {
    expect(cropFilter(1920, 1080, settings({ shape: "9:16" }))).toMatchObject({
      filter: "crop=608:1080:656:0,scale=1080:1920:flags=lanczos,setsar=1",
      aspect: "9:16",
    });
  });

  it("always uses even sizes and positions that stay inside the video, even for odd sizes", () => {
    for (const [w, h] of [[1281, 721], [1920, 1080], [1080, 1350]] as const) {
      for (const z of [1, 1.13, 1.5]) {
        for (const [cx, cy] of [[0, 0], [0.5, 0.5], [1, 1]] as const) {
          const { filter } = cropFilter(w, h, settings({ zoom: z, centerX: cx, centerY: cy }));
          const [cw, ch, x, y] = filter.slice(5, filter.indexOf(",")).split(":").map(Number);
          for (const n of [cw, ch, x, y]) expect(n % 2).toBe(0);
          expect(x + cw).toBeLessThanOrEqual(w);
          expect(y + ch).toBeLessThanOrEqual(h);
        }
      }
    }
  });
});

describe("cropFileName", () => {
  it("makes a tidy name from the title", () => {
    expect(cropFileName("D2LT - PR: Launch!")).toBe("d2lt---pr-launch-cropped");
    expect(cropFileName("")).toBe("video-cropped");
    expect(cropFileName(null)).toBe("video-cropped");
  });
});
