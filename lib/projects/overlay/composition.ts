// Builds the HyperFrames page for an avatar-on-slides video: each scene is
// one timed segment, played back to back.
//   bubble: the slide fills the frame and the avatar talks from a circle at
//           that slide's own position and size;
//   voice:  the slide fills the frame and only the avatar's voice is heard;
//   avatar: the avatar fills the frame (an avatar scene, or a slide set to
//           show the avatar full screen);
//   image / video: silent media, full-frame, no avatar.
//
// Format per the HyperFrames docs (html-schema, 2026-11-30) and two real
// renders that day: a root with data-composition-id/start/duration/width/
// height, timed <img class="clip"> and <video data-has-audio="true">
// elements (seconds), and one paused GSAP timeline registered on
// window.__timelines under the composition id. Paint order is CSS z-index
// (data-track-index is display only). Every file name is ours, so no user
// text is ever written into the page.

export type OverlayCorner = "TOP_LEFT" | "TOP_RIGHT" | "BOTTOM_LEFT" | "BOTTOM_RIGHT";
export type OverlayPosition =
  | "TOP_LEFT"
  | "TOP_CENTER"
  | "TOP_RIGHT"
  | "CENTER_LEFT"
  | "CENTER"
  | "CENTER_RIGHT"
  | "BOTTOM_LEFT"
  | "BOTTOM_CENTER"
  | "BOTTOM_RIGHT";
export type OverlaySize = "SMALL" | "MEDIUM" | "LARGE";
export type OverlayAspectRatio = "16:9" | "9:16" | "1:1" | "4:5";

export const OVERLAY_POSITIONS: OverlayPosition[] = [
  "TOP_LEFT",
  "TOP_CENTER",
  "TOP_RIGHT",
  "CENTER_LEFT",
  "CENTER",
  "CENTER_RIGHT",
  "BOTTOM_LEFT",
  "BOTTOM_CENTER",
  "BOTTOM_RIGHT",
];

export type OverlaySegment =
  | { kind: "bubble"; slideFile: string; clipFile: string; duration: number; position: OverlayPosition; size: OverlaySize }
  | { kind: "voice"; slideFile: string; clipFile: string; duration: number }
  | { kind: "avatar"; clipFile: string; duration: number }
  | { kind: "image"; file: string; duration: number }
  | { kind: "video"; file: string; duration: number };

export const COMPOSITION_SIZE: Record<OverlayAspectRatio, { width: number; height: number }> = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
};

// Circle diameter as a share of the frame's shorter side. MEDIUM matches the
// test renders the owner approved (about 380 px on a 1080 px frame).
export const SIZE_SHARE: Record<OverlaySize, number> = { SMALL: 0.27, MEDIUM: 0.35, LARGE: 0.44 };
export const MARGIN_SHARE = 0.06;
const RING_PX = 12;

const GSAP_URL = "https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js";

export function isOverlayAspectRatio(value: string): value is OverlayAspectRatio {
  return value in COMPOSITION_SIZE;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

// Where the circle sits, in pixels of the composition. Also used (as
// fractions) by the editor's slide preview, so both always agree.
export function bubbleBox(aspectRatio: OverlayAspectRatio, position: OverlayPosition, size: OverlaySize) {
  const { width, height } = COMPOSITION_SIZE[aspectRatio];
  const short = Math.min(width, height);
  const diameter = Math.round(short * SIZE_SHARE[size]);
  const margin = Math.round(short * MARGIN_SHARE);
  const left = position.endsWith("LEFT")
    ? margin
    : position.endsWith("RIGHT")
      ? width - margin - diameter
      : Math.round((width - diameter) / 2);
  const top = position.startsWith("TOP")
    ? margin
    : position.startsWith("BOTTOM")
      ? height - margin - diameter
      : Math.round((height - diameter) / 2);
  return { left, top, diameter, width, height };
}

export function buildOverlayComposition(params: {
  aspectRatio: OverlayAspectRatio;
  segments: OverlaySegment[];
  watermark?: { file: string; corner: OverlayCorner } | null;
}): { html: string; durationSeconds: number } {
  const { width, height } = COMPOSITION_SIZE[params.aspectRatio];

  const elements: string[] = [];
  const pops: string[] = [];
  let start = 0;
  let previousBubble: string | null = null;
  params.segments.forEach((segment, i) => {
    const n = i + 1;
    const duration = round(segment.duration);
    const at = round(start);
    const timing = `data-start="${at}" data-duration="${duration}"`;
    let thisBubble: string | null = null;
    if (segment.kind === "bubble") {
      const box = bubbleBox(params.aspectRatio, segment.position, segment.size);
      const ring = `left: ${box.left - RING_PX}px; top: ${box.top - RING_PX}px; width: ${box.diameter + 2 * RING_PX}px; height: ${box.diameter + 2 * RING_PX}px;`;
      const circle = `left: ${box.left}px; top: ${box.top}px; width: ${box.diameter}px; height: ${box.diameter}px;`;
      elements.push(`<img id="slide${n}" class="clip full" src="${segment.slideFile}" ${timing} data-track-index="0" />`);
      elements.push(`<div id="ring${n}" class="clip ring" style="${ring}" ${timing} data-track-index="1"></div>`);
      elements.push(`<video id="avatar${n}" class="bubble" style="${circle}" src="${segment.clipFile}" ${timing} data-track-index="2" data-has-audio="true" playsinline></video>`);
      thisBubble = `${segment.position}/${segment.size}`;
      // Pops in when the circle appears or moves; stays put across slides
      // that keep the same spot, so it doesn't flicker between them.
      if (thisBubble !== previousBubble) {
        pops.push(`timeline.fromTo("#ring${n}", { scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.4, ease: "back.out(1.6)" }, ${at});`);
      }
    } else if (segment.kind === "voice") {
      elements.push(`<img id="slide${n}" class="clip full" src="${segment.slideFile}" ${timing} data-track-index="0" />`);
      // Heard, not seen: the clip stays in the page (so its audio is mixed)
      // but is invisible.
      elements.push(`<video id="avatar${n}" class="voice" src="${segment.clipFile}" ${timing} data-track-index="2" data-has-audio="true" playsinline></video>`);
    } else if (segment.kind === "avatar") {
      elements.push(`<video id="avatar${n}" class="full" src="${segment.clipFile}" ${timing} data-track-index="0" data-has-audio="true" playsinline></video>`);
    } else if (segment.kind === "image") {
      elements.push(`<img id="image${n}" class="clip full" src="${segment.file}" ${timing} data-track-index="0" />`);
    } else {
      elements.push(`<video id="media${n}" class="full" src="${segment.file}" ${timing} data-track-index="0" data-has-audio="true" playsinline></video>`);
    }
    previousBubble = thisBubble;
    start += duration;
  });
  const total = round(start);

  if (params.watermark) {
    elements.push(`<img id="watermark" class="clip watermark" src="${params.watermark.file}" data-start="0" data-duration="${total}" data-track-index="3" />`);
  }

  const wm = params.watermark ? watermarkCss(params.watermark.corner, Math.min(width, height)) : "";
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${width}, height=${height}" />
    <script src="${GSAP_URL}"></script>
    <style>
      body { margin: 0; background: #000; }
      #root { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; background: #000; }
      .full { position: absolute; inset: 0; width: ${width}px; height: ${height}px; object-fit: contain; z-index: 1; }
      video.full { object-fit: cover; }
      .ring { position: absolute; border-radius: 50%; background: #ffffff; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45); z-index: 2; }
      .bubble { position: absolute; border-radius: 50%; clip-path: circle(50% at 50% 50%); object-fit: cover; object-position: 50% 30%; z-index: 3; }
      .voice { position: absolute; left: 0; top: 0; width: 2px; height: 2px; opacity: 0; z-index: 0; }
      ${wm}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${width}" data-height="${height}">
      ${elements.join("\n      ")}
    </div>
    <script>
      window.__timelines = window.__timelines || {};
      const timeline = gsap.timeline({ paused: true });
      ${pops.join("\n      ")}
      timeline.set({}, {}, ${total});
      window.__timelines.main = timeline;
    </script>
  </body>
</html>
`;
  return { html, durationSeconds: total };
}

function watermarkCss(corner: OverlayCorner, short: number): string {
  const margin = Math.round(short * 0.04);
  const vertical = corner.startsWith("TOP") ? `top: ${margin}px;` : `bottom: ${margin}px;`;
  const horizontal = corner.endsWith("LEFT") ? `left: ${margin}px;` : `right: ${margin}px;`;
  return `.watermark { position: absolute; ${vertical} ${horizontal} max-width: ${Math.round(short * 0.22)}px; max-height: ${Math.round(short * 0.12)}px; object-fit: contain; z-index: 4; }`;
}
