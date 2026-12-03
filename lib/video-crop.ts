// "Crop and download video": the maths shared by the editor preview (browser)
// and the ffmpeg crop (server), so the frame you see is exactly what you get.
// Pure: no server imports.
//
// A crop is described independently of pixel sizes:
//   shape   the output's shape ("same" keeps the video's own);
//   zoom    1 = the largest frame of that shape that fits the video, up to
//           MAX_ZOOM (a smaller frame, so the picture is enlarged);
//   centerX/centerY  the middle of the frame, as fractions of the video
//           (0..1). It's clamped so the frame never leaves the video.

export const CROP_SHAPES = ["same", "16:9", "9:16", "1:1", "4:5"] as const;
export type CropShape = (typeof CROP_SHAPES)[number];
export type OutputAspect = Exclude<CropShape, "same">;

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 1.5;
// Long videos take long to crop; this keeps one crop inside a single
// server request.
export const MAX_CROP_SECONDS = 10 * 60;

export type CropSettings = { shape: CropShape; zoom: number; centerX: number; centerY: number };
export type Rect = { x: number; y: number; width: number; height: number };

export const OUTPUT_SIZE: Record<OutputAspect, { width: number; height: number }> = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
};

const ASPECT_VALUE: Record<OutputAspect, number> = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1, "4:5": 4 / 5 };

// The output shape for "same": the supported shape closest to the video's.
export function outputAspectFor(shape: CropShape, sourceWidth: number, sourceHeight: number): OutputAspect {
  if (shape !== "same") return shape;
  const ratio = sourceWidth / sourceHeight;
  let best: OutputAspect = "16:9";
  for (const a of Object.keys(ASPECT_VALUE) as OutputAspect[]) {
    if (Math.abs(Math.log(ASPECT_VALUE[a] / ratio)) < Math.abs(Math.log(ASPECT_VALUE[best] / ratio))) best = a;
  }
  return best;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// The part of the video that's kept, in the video's own pixels.
export function cropRect(sourceWidth: number, sourceHeight: number, settings: CropSettings): Rect {
  const aspect = ASPECT_VALUE[outputAspectFor(settings.shape, sourceWidth, sourceHeight)];
  // Largest frame of that shape that fits inside the video.
  let width = sourceWidth;
  let height = width / aspect;
  if (height > sourceHeight) {
    height = sourceHeight;
    width = height * aspect;
  }
  const zoom = clamp(Number.isFinite(settings.zoom) ? settings.zoom : 1, MIN_ZOOM, MAX_ZOOM);
  width /= zoom;
  height /= zoom;
  const cx = clamp(settings.centerX, 0, 1) * sourceWidth;
  const cy = clamp(settings.centerY, 0, 1) * sourceHeight;
  const x = clamp(cx - width / 2, 0, sourceWidth - width);
  const y = clamp(cy - height / 2, 0, sourceHeight - height);
  return { x, y, width, height };
}

// The centre point that puts the frame's bottom edge on the video's bottom
// edge (the "keep the bottom" button), at the current zoom and shape.
export function bottomCenterY(sourceWidth: number, sourceHeight: number, settings: CropSettings): number {
  const rect = cropRect(sourceWidth, sourceHeight, { ...settings, centerY: 1 });
  return (rect.y + rect.height / 2) / sourceHeight;
}

// ffmpeg's video filter for a crop: cut out the frame (in whole, even
// pixels, which the H.264 encoder needs), then resize it to the output's
// full size. The sound isn't touched. Tested on 2026-12-03 against Rachel's
// video: same result as the HyperFrames render, made in 1.2 s for 8 s of video
// on two threads.
export function cropFilter(
  sourceWidth: number,
  sourceHeight: number,
  settings: CropSettings,
): { filter: string; aspect: OutputAspect; width: number; height: number } {
  const aspect = outputAspectFor(settings.shape, sourceWidth, sourceHeight);
  const { width, height } = OUTPUT_SIZE[aspect];
  const rect = cropRect(sourceWidth, sourceHeight, settings);
  // Nearest even number, never below 0 or past the largest even value allowed.
  const even = (n: number, max: number) => Math.min(Math.max(0, Math.round(n / 2) * 2), max - (max % 2));
  const w = Math.max(2, even(rect.width, sourceWidth));
  const h = Math.max(2, even(rect.height, sourceHeight));
  const x = even(rect.x, sourceWidth - w);
  const y = even(rect.y, sourceHeight - h);
  return { filter: `crop=${w}:${h}:${x}:${y},scale=${width}:${height}:flags=lanczos,setsar=1`, aspect, width, height };
}

// A safe file name for the download, from the video's title.
export function cropFileName(title: string | null | undefined): string {
  const base = (title ?? "")
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60)
    .toLowerCase();
  return `${base || "video"}-cropped`;
}
