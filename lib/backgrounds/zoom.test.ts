import { describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";
import sharp from "sharp";

vi.mock("@/lib/prisma", () => ({ default: {} }));
import {
  adjustKey,
  backgroundAdjustSchema,
  DEFAULT_ADJUST,
  ffmpegVideoFilter,
  isDefaultAdjust,
  normalizeAdjust,
  readAdjust,
  zoomCrop,
} from "@/lib/backgrounds/adjust";
import { applyBackgroundAdjust, applyBackgroundVideoAdjust } from "@/lib/backgrounds/renditions";

describe("zoom settings", () => {
  it("leaves settings saved before zoom existed exactly as they were", () => {
    const old = { darken: 20, warmth: -5, saturation: 90, blur: 1.5 };
    expect(adjustKey(old)).toBe("d20-w-5-s90-b1.5");
    expect(readAdjust(old)).toEqual(old);
    expect(readAdjust({ ...old, zoom: 100, focusX: 10, focusY: 90 })).toEqual(old);
  });

  it("counts zoom alone as an adjustment, and stores the focus with it", () => {
    expect(isDefaultAdjust({ ...DEFAULT_ADJUST, zoom: 150 })).toBe(false);
    expect(normalizeAdjust({ ...DEFAULT_ADJUST, zoom: 150 })).toEqual({ ...DEFAULT_ADJUST, zoom: 150, focusX: 50, focusY: 50 });
    expect(adjustKey({ ...DEFAULT_ADJUST, zoom: 150, focusX: 20, focusY: 70 })).toBe("d0-w0-s100-b0-z150-x20-y70");
  });

  it("only accepts zoom 100 to 200 and focus 0 to 100", () => {
    expect(backgroundAdjustSchema.safeParse({ ...DEFAULT_ADJUST, zoom: 250 }).success).toBe(false);
    expect(backgroundAdjustSchema.safeParse({ ...DEFAULT_ADJUST, zoom: 90 }).success).toBe(false);
    expect(backgroundAdjustSchema.safeParse({ ...DEFAULT_ADJUST, zoom: 150, focusX: 101 }).success).toBe(false);
    expect(backgroundAdjustSchema.safeParse({ ...DEFAULT_ADJUST, zoom: 150, focusX: 0, focusY: 100 }).success).toBe(true);
  });

  it("crops 1/zoom of the picture at the focus", () => {
    expect(zoomCrop(DEFAULT_ADJUST, 1000, 500)).toBeNull();
    expect(zoomCrop({ ...DEFAULT_ADJUST, zoom: 200 }, 1000, 500)).toEqual({ left: 250, top: 125, width: 500, height: 250 });
    expect(zoomCrop({ ...DEFAULT_ADJUST, zoom: 200, focusX: 0, focusY: 100 }, 1000, 500)).toEqual({ left: 0, top: 250, width: 500, height: 250 });
    expect(zoomCrop({ ...DEFAULT_ADJUST, zoom: 200, focusX: 100, focusY: 0 }, 1000, 500)).toEqual({ left: 500, top: 0, width: 500, height: 250 });
  });

  it("crops a video before scaling it", () => {
    const f = ffmpegVideoFilter({ ...DEFAULT_ADJUST, zoom: 200, focusX: 0, focusY: 0 }, 1920, 1080);
    expect(f.startsWith("crop=960:540:0:0,scale=1920:1080")).toBe(true);
  });
});

// A picture split into four coloured quarters: zooming 200% into a corner
// should give only that corner's colour, at the original size.
const QUARTERS = { topLeft: [220, 40, 40], topRight: [40, 220, 40], bottomLeft: [40, 40, 220], bottomRight: [220, 220, 40] };

async function quarterPhoto(width: number, height: number): Promise<Buffer> {
  const w = width / 2;
  const h = height / 2;
  const tile = (rgb: number[]) =>
    sharp({ create: { width: w, height: h, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();
  return sharp({ create: { width, height, channels: 3, background: "#000000" } })
    .composite([
      { input: await tile(QUARTERS.topLeft), left: 0, top: 0 },
      { input: await tile(QUARTERS.topRight), left: w, top: 0 },
      { input: await tile(QUARTERS.bottomLeft), left: 0, top: h },
      { input: await tile(QUARTERS.bottomRight), left: w, top: h },
    ])
    .png()
    .toBuffer();
}

async function pixelAt(buffer: Buffer, fx: number, fy: number) {
  const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
  const x = Math.floor(info.width * fx);
  const y = Math.floor(info.height * fy);
  const i = (y * info.width + x) * info.channels;
  return { rgb: [data[i], data[i + 1], data[i + 2]], width: info.width, height: info.height };
}

const near = (actual: number[], expected: number[], tolerance = 12) =>
  actual.forEach((v, i) => expect(Math.abs(v - expected[i])).toBeLessThanOrEqual(tolerance));

describe("zoomed photo (real pixels)", () => {
  it("200% into the top-left keeps only that quarter, at full size", async () => {
    const out = await applyBackgroundAdjust(await quarterPhoto(400, 200), { ...DEFAULT_ADJUST, zoom: 200, focusX: 0, focusY: 0 });
    for (const [fx, fy] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]]) {
      const p = await pixelAt(out, fx, fy);
      expect([p.width, p.height]).toEqual([400, 200]);
      near(p.rgb, QUARTERS.topLeft);
    }
  });

  it("200% into the bottom-right keeps only that quarter", async () => {
    const out = await applyBackgroundAdjust(await quarterPhoto(400, 200), { ...DEFAULT_ADJUST, zoom: 200, focusX: 100, focusY: 100 });
    near((await pixelAt(out, 0.1, 0.1)).rgb, QUARTERS.bottomRight);
    near((await pixelAt(out, 0.9, 0.9)).rgb, QUARTERS.bottomRight);
  });

  it("150% at the centre still shows all four quarters", async () => {
    const out = await applyBackgroundAdjust(await quarterPhoto(400, 200), { ...DEFAULT_ADJUST, zoom: 150 });
    near((await pixelAt(out, 0.1, 0.1)).rgb, QUARTERS.topLeft);
    near((await pixelAt(out, 0.9, 0.9)).rgb, QUARTERS.bottomRight);
  });
});

describe("zoomed video (real ffmpeg)", () => {
  const ff = ffmpegPath as unknown as string;

  // A 1-second clip: red on the left half, blue on the right.
  function splitClip(): Buffer {
    const dir = mkdtempSync(path.join(tmpdir(), "bgzoom-"));
    const out = path.join(dir, "c.mp4");
    const r = spawnSync(ff, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "color=c=0xDC2828:s=160x180:d=1:r=10",
      "-f", "lavfi", "-i", "color=c=0x2828DC:s=160x180:d=1:r=10",
      "-filter_complex", "[0:v][1:v]hstack=inputs=2",
      "-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-pix_fmt", "yuv444p", out,
    ]);
    if (r.status !== 0) throw new Error(String(r.stderr));
    const buf = readFileSync(out);
    rmSync(dir, { recursive: true, force: true });
    return buf;
  }

  async function frame(video: Buffer): Promise<Buffer> {
    const dir = mkdtempSync(path.join(tmpdir(), "bgzoomf-"));
    const vin = path.join(dir, "v.mp4");
    const png = path.join(dir, "f.png");
    writeFileSync(vin, video);
    spawnSync(ff, ["-hide_banner", "-loglevel", "error", "-y", "-ss", "0.5", "-i", vin, "-frames:v", "1", png]);
    const buf = readFileSync(png);
    rmSync(dir, { recursive: true, force: true });
    return buf;
  }

  it("200% on the right half keeps only blue, at the original size", async () => {
    const out = await frame(await applyBackgroundVideoAdjust(splitClip(), { ...DEFAULT_ADJUST, zoom: 200, focusX: 100, focusY: 50 }));
    const left = await pixelAt(out, 0.05, 0.5);
    expect([left.width, left.height]).toEqual([320, 180]);
    near(left.rgb, [40, 40, 220], 30);
    near((await pixelAt(out, 0.95, 0.5)).rgb, [40, 40, 220], 30);
  }, 60_000);
});

describe("zoomed video pixels", () => {
  it("are square (no stretched aspect after the crop)", () => {
    expect(ffmpegVideoFilter({ ...DEFAULT_ADJUST, zoom: 140, focusX: 76, focusY: 50 }, 1920, 1080)).toContain("scale=1920:1080:flags=bicubic,setsar=1");
  });
});
