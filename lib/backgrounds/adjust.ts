import { z } from "zod";

// Photo background adjustments, shared by the editor preview (an SVG colour
// matrix + CSS blur) and the server (sharp recomb + blur on the real photo),
// so the preview matches what is rendered. Every colour change folds into ONE
// 3x3 matrix applied in sRGB:
//   - darken: a black overlay at alpha a, i.e. every channel x (1 - a);
//   - warmth: red up / blue down (or the reverse for cooler);
//   - saturation: the standard luminance-weighted saturate matrix (the same
//     constants SVG feColorMatrix type="saturate" uses).
// Blur is stored relative to the image width, so it looks the same on the
// small preview and the full-size photo.
//
// Zoom (owner's request, 2026-12-16) crops to 1/zoom of the picture and
// scales that back up to the original size, before the blur and colour. The
// focus says which part stays in view: 0 = the left/top edge, 50 = the
// centre, 100 = the right/bottom edge. Zoom and focus are optional and left
// out at 100%, so settings saved before zoom existed are unchanged (same
// cache key, same project hash).

export type BackgroundAdjust = {
  // Black overlay strength, 0 to 70 (%).
  darken: number;
  // -100 (cooler) to 100 (warmer).
  warmth: number;
  // Colour intensity, 0 (greyscale) to 150 (%); 100 is unchanged.
  saturation: number;
  // 0 to 10; the blur radius is (blur / 1000) x the image width.
  blur: number;
  // 100 (off) to 200 (%). Absent = 100.
  zoom?: number;
  // 0 to 100; which part stays in view when zoomed. Absent = 50 (centre).
  focusX?: number;
  focusY?: number;
};

export const DEFAULT_ADJUST: BackgroundAdjust = { darken: 0, warmth: 0, saturation: 100, blur: 0 };

// One-click starting points for the colour and blur (owner's request,
// 2026-12-16); the sliders still fine-tune from there. A preset never
// changes the zoom or position. A new background starts at "Original".
export type AdjustPresetValues = Pick<BackgroundAdjust, "darken" | "warmth" | "saturation" | "blur">;
export const BACKGROUND_PRESETS: { id: string; label: string; values: AdjustPresetValues }[] = [
  { id: "original", label: "Original", values: { darken: 0, warmth: 0, saturation: 100, blur: 0 } },
  { id: "subtle", label: "Subtle", values: { darken: 15, warmth: 0, saturation: 100, blur: 2 } },
  { id: "soft-focus", label: "Soft focus", values: { darken: 10, warmth: 0, saturation: 100, blur: 5 } },
  { id: "darker", label: "Darker", values: { darken: 35, warmth: 0, saturation: 90, blur: 2 } },
  { id: "muted", label: "Muted", values: { darken: 20, warmth: 0, saturation: 60, blur: 2 } },
  { id: "warm", label: "Warm", values: { darken: 10, warmth: 30, saturation: 105, blur: 1 } },
  { id: "cool", label: "Cool", values: { darken: 10, warmth: -30, saturation: 95, blur: 1 } },
];

// The preset these settings match exactly, or null (customised).
export function matchingPreset(a: BackgroundAdjust): string | null {
  const hit = BACKGROUND_PRESETS.find(
    (p) => p.values.darken === a.darken && p.values.warmth === a.warmth && p.values.saturation === a.saturation && p.values.blur === a.blur,
  );
  return hit?.id ?? null;
}

export const backgroundAdjustSchema = z
  .object({
    darken: z.number().int().min(0).max(70),
    warmth: z.number().int().min(-100).max(100),
    saturation: z.number().int().min(0).max(150),
    blur: z.number().min(0).max(10),
    zoom: z.number().int().min(100).max(200).optional(),
    focusX: z.number().int().min(0).max(100).optional(),
    focusY: z.number().int().min(0).max(100).optional(),
  })
  .strict();

export function zoomOf(a: BackgroundAdjust): number {
  return a.zoom ?? 100;
}

export function focusOf(a: BackgroundAdjust): { x: number; y: number } {
  return { x: a.focusX ?? 50, y: a.focusY ?? 50 };
}

// Drops zoom and focus at 100% (so they're only stored when used) and fills
// in the focus when zoomed.
export function normalizeAdjust(a: BackgroundAdjust): BackgroundAdjust {
  const { zoom, focusX, focusY, ...rest } = a;
  if (!zoom || zoom <= 100) return rest;
  return { ...rest, zoom, focusX: focusX ?? 50, focusY: focusY ?? 50 };
}

// The part of a width x height picture that stays in view, in its pixels,
// or null when not zoomed.
export function zoomCrop(a: BackgroundAdjust, width: number, height: number): { left: number; top: number; width: number; height: number } | null {
  const z = zoomOf(a) / 100;
  if (z <= 1) return null;
  const f = focusOf(a);
  const cw = Math.max(1, Math.round(width / z));
  const ch = Math.max(1, Math.round(height / z));
  return {
    left: Math.round(((width - cw) * f.x) / 100),
    top: Math.round(((height - ch) * f.y) / 100),
    width: cw,
    height: ch,
  };
}

export function isDefaultAdjust(a: BackgroundAdjust | null | undefined): boolean {
  return !a || (a.darken === 0 && a.warmth === 0 && a.saturation === 100 && a.blur === 0 && zoomOf(a) === 100);
}

// Reads a stored JSON value defensively: anything invalid counts as no adjustment.
export function readAdjust(value: unknown): BackgroundAdjust | null {
  const parsed = backgroundAdjustSchema.safeParse(value);
  return parsed.success && !isDefaultAdjust(parsed.data) ? normalizeAdjust(parsed.data) : null;
}

// Stable cache key for an adjusted copy.
export function adjustKey(a: BackgroundAdjust): string {
  const base = `d${a.darken}-w${a.warmth}-s${a.saturation}-b${a.blur}`;
  if (zoomOf(a) === 100) return base;
  const f = focusOf(a);
  return `${base}-z${zoomOf(a)}-x${f.x}-y${f.y}`;
}

// Luminance weights used by SVG feColorMatrix type="saturate".
const LR = 0.213;
const LG = 0.715;
const LB = 0.072;
// Strongest warmth shifts red/blue by this fraction.
const WARMTH_MAX = 0.2;

type Matrix3 = [[number, number, number], [number, number, number], [number, number, number]];

// Row i gives output channel i (R, G, B) as a mix of the input channels.
export function colourMatrix(a: BackgroundAdjust): Matrix3 {
  const s = a.saturation / 100;
  const sat: Matrix3 = [
    [LR + (1 - LR) * s, LG - LG * s, LB - LB * s],
    [LR - LR * s, LG + (1 - LG) * s, LB - LB * s],
    [LR - LR * s, LG - LG * s, LB + (1 - LB) * s],
  ];
  const w = (a.warmth / 100) * WARMTH_MAX;
  const channelScale = [1 + w, 1, 1 - w];
  const dark = 1 - a.darken / 100;
  return sat.map((row, i) => row.map((v) => v * channelScale[i] * dark)) as Matrix3;
}

// feColorMatrix type="matrix" values: 4x5 row-major (RGBA, plus offset).
export function svgColourMatrixValues(a: BackgroundAdjust): string {
  const m = colourMatrix(a);
  const r = (n: number) => Number(n.toFixed(5));
  return [...m.map((row) => [...row.map(r), 0, 0]), [0, 0, 0, 1, 0]].map((row) => row.join(" ")).join(" ");
}

export function blurSigma(a: BackgroundAdjust, imageWidth: number): number {
  return (a.blur / 1000) * imageWidth;
}

// The same adjustment as an ffmpeg -vf chain for video backgrounds: bound the
// long edge to 1920, blur (width-relative, like photos), then the same colour
// matrix via colorchannelmixer (rr = row R / column R, and so on), in RGB.
export function ffmpegVideoFilter(a: BackgroundAdjust, width: number, height: number): string {
  const scale = Math.min(1, 1920 / Math.max(width, height));
  // Even dimensions, as yuv420p output requires.
  const w = Math.max(2, Math.round((width * scale) / 2) * 2);
  const h = Math.max(2, Math.round((height * scale) / 2) * 2);
  const steps: string[] = [];
  // Zoom: crop the source first (even sizes and offsets for yuv420p), then
  // the scale below brings it back to the full output size.
  const crop = zoomCrop(a, width, height);
  if (crop) {
    const even = (n: number) => Math.max(2, Math.floor(n / 2) * 2);
    steps.push(`crop=${even(crop.width)}:${even(crop.height)}:${Math.floor(crop.left / 2) * 2}:${Math.floor(crop.top / 2) * 2}`);
  }
  // setsar=1: square pixels. After a zoom crop, rounding to even sizes
  // makes the crop's shape very slightly off the output's, and without
  // this ffmpeg marks the copy with non-square pixels to make up for it.
  steps.push(`scale=${w}:${h}:flags=bicubic`, "setsar=1");
  const sigma = blurSigma(a, w);
  if (sigma >= 0.3) steps.push(`gblur=sigma=${sigma.toFixed(2)}`);
  const m = colourMatrix(a);
  const f = (n: number) => n.toFixed(5);
  steps.push(
    "format=gbrp",
    `colorchannelmixer=rr=${f(m[0][0])}:rg=${f(m[0][1])}:rb=${f(m[0][2])}:gr=${f(m[1][0])}:gg=${f(m[1][1])}:gb=${f(m[1][2])}:br=${f(m[2][0])}:bg=${f(m[2][1])}:bb=${f(m[2][2])}`,
    "format=yuv420p",
  );
  return steps.join(",");
}
