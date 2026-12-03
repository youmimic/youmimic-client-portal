// "Crop and download video": the maths shared by the editor preview (browser)
// and the render (server), so the frame you see is exactly what you get.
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
// Long videos take long to render; this keeps one crop inside a single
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

// The HyperFrames page: the whole video, scaled and shifted so the crop
// fills the output frame, with its sound. Same format as the avatar-on-slides
// pages (lib/projects/overlay/composition.ts), proven by a real render on
// 2026-12-03 (Rachel's video enlarged 7%, sound kept).
export function buildCropComposition(params: {
  sourceWidth: number;
  sourceHeight: number;
  settings: CropSettings;
  durationSeconds: number;
  file: string;
}): { html: string; aspect: OutputAspect } {
  const aspect = outputAspectFor(params.settings.shape, params.sourceWidth, params.sourceHeight);
  const { width: W, height: H } = OUTPUT_SIZE[aspect];
  const rect = cropRect(params.sourceWidth, params.sourceHeight, params.settings);
  const scale = W / rect.width;
  const videoW = Math.round(params.sourceWidth * scale);
  const videoH = Math.round(params.sourceHeight * scale);
  const left = Math.round(-rect.x * scale);
  const top = Math.round(-rect.y * scale);
  // Rounded down to whole milliseconds (never past the source's end); the
  // small nudge stops 8.04 * 1000 = 8039.999... becoming 8.039.
  const duration = Math.floor(params.durationSeconds * 1000 + 1e-6) / 1000;

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${W}, height=${H}" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>
    <style>
      body { margin: 0; background: #000; }
      #root { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; background: #000; }
      #source { position: absolute; left: ${left}px; top: ${top}px; width: ${videoW}px; height: ${videoH}px; object-fit: fill; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${duration}" data-width="${W}" data-height="${H}">
      <video id="source" src="${params.file}" data-start="0" data-duration="${duration}" data-track-index="0" data-has-audio="true" playsinline></video>
    </div>
    <script>
      window.__timelines = window.__timelines || {};
      const timeline = gsap.timeline({ paused: true });
      timeline.set({}, {}, ${duration});
      window.__timelines.main = timeline;
    </script>
  </body>
</html>
`;
  return { html, aspect };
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
