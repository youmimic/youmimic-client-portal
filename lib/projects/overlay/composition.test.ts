import { describe, expect, it } from "vitest";
import { bubbleBox, buildOverlayComposition, OVERLAY_POSITIONS, type OverlayPosition, type OverlaySegment } from "@/lib/projects/overlay/composition";

describe("bubbleBox", () => {
  it("matches the size the owner saw in the test renders (medium, bottom right, 16:9)", () => {
    // About the test's 380 px circle, 64 px in from the edges of a 1920 x 1080 frame.
    expect(bubbleBox("16:9", "BOTTOM_RIGHT", "MEDIUM")).toMatchObject({ left: 1920 - 65 - 378, top: 1080 - 65 - 378, diameter: 378 });
  });

  it("places the circle on a 3 x 3 grid: edges keep a margin, centres are centred", () => {
    const d = 378;
    const at = (p: (typeof OVERLAY_POSITIONS)[number]) => {
      const { left, top } = bubbleBox("16:9", p, "MEDIUM");
      return [left, top];
    };
    expect(at("TOP_LEFT")).toEqual([65, 65]);
    expect(at("TOP_CENTER")).toEqual([Math.round((1920 - d) / 2), 65]);
    expect(at("CENTER_LEFT")).toEqual([65, Math.round((1080 - d) / 2)]);
    expect(at("CENTER")).toEqual([Math.round((1920 - d) / 2), Math.round((1080 - d) / 2)]);
    expect(at("BOTTOM_LEFT")).toEqual([65, 1080 - 65 - d]);
    expect(new Set(OVERLAY_POSITIONS.map((p) => at(p).join(","))).size).toBe(9);
  });

  it("sizes the circle from the shorter side, so portrait frames work too", () => {
    const portrait = bubbleBox("9:16", "BOTTOM_LEFT", "LARGE");
    expect(portrait.diameter).toBe(Math.round(1080 * 0.44));
    expect(portrait).toMatchObject({ left: 65, top: 1920 - 65 - portrait.diameter });
    expect(bubbleBox("1:1", "TOP_RIGHT", "SMALL").diameter).toBeLessThan(bubbleBox("1:1", "TOP_RIGHT", "LARGE").diameter);
  });
});

describe("buildOverlayComposition", () => {
  const segments: OverlaySegment[] = [
    { kind: "bubble", slideFile: "assets/slide1.png", clipFile: "assets/clip1.mp4", duration: 4, position: "BOTTOM_RIGHT", size: "MEDIUM" },
    { kind: "avatar", clipFile: "assets/clip2.mp4", duration: 3.5 },
    { kind: "image", file: "assets/media3.jpg", duration: 2 },
    { kind: "video", file: "assets/media4.mp4", duration: 6.25 },
    { kind: "voice", slideFile: "assets/slide5.png", clipFile: "assets/clip5.mp4", duration: 3 },
  ];

  it("plays the segments back to back and declares the total length", () => {
    const { html, durationSeconds } = buildOverlayComposition({ aspectRatio: "16:9", segments });
    expect(durationSeconds).toBe(18.75);
    expect(html).toContain('data-composition-id="main" data-start="0" data-duration="18.75" data-width="1920" data-height="1080"');
    expect(html).toContain('id="slide1" class="clip full" src="assets/slide1.png" data-start="0" data-duration="4"');
    expect(html).toContain('id="avatar2" class="full" src="assets/clip2.mp4" data-start="4" data-duration="3.5"');
    expect(html).toContain('id="image3" class="clip full" src="assets/media3.jpg" data-start="7.5" data-duration="2"');
    expect(html).toContain('id="media4" class="full" src="assets/media4.mp4" data-start="9.5" data-duration="6.25"');
    expect(html).toContain('id="slide5" class="clip full" src="assets/slide5.png" data-start="15.75" data-duration="3"');
  });

  it("puts each slide's circle where that slide asks, with the avatar's voice audible", () => {
    const box = bubbleBox("16:9", "BOTTOM_RIGHT", "MEDIUM");
    const { html } = buildOverlayComposition({ aspectRatio: "16:9", segments });
    expect(html).toContain(
      `id="avatar1" class="bubble" style="left: ${box.left}px; top: ${box.top}px; width: ${box.diameter}px; height: ${box.diameter}px;" src="assets/clip1.mp4" data-start="0" data-duration="4" data-track-index="2" data-has-audio="true"`,
    );
    expect(html).toContain('id="ring1" class="clip ring"');
    // No circle over a full-screen avatar or silent media.
    expect(html).not.toMatch(/id="ring[234]"/);
  });

  it("keeps a hidden avatar's voice but not its picture", () => {
    const { html } = buildOverlayComposition({ aspectRatio: "16:9", segments });
    expect(html).toContain('id="avatar5" class="voice" src="assets/clip5.mp4" data-start="15.75" data-duration="3" data-track-index="2" data-has-audio="true"');
    expect(html).not.toContain('id="ring5"');
    expect(html).toContain(".voice { position: absolute; left: 0; top: 0; width: 2px; height: 2px; opacity: 0;");
    expect(html.match(/data-has-audio="true"/g)).toHaveLength(4);
  });

  it("pops the circle in when it appears or moves, not between slides that keep the same spot", () => {
    const slide = (n: number, position: OverlayPosition): OverlaySegment => ({
      kind: "bubble",
      slideFile: `assets/slide${n}.png`,
      clipFile: `assets/clip${n}.mp4`,
      duration: 2,
      position,
      size: "MEDIUM",
    });
    const { html } = buildOverlayComposition({
      aspectRatio: "16:9",
      segments: [slide(1, "BOTTOM_RIGHT"), slide(2, "BOTTOM_RIGHT"), slide(3, "TOP_LEFT"), { kind: "avatar", clipFile: "assets/clip4.mp4", duration: 2 }, slide(5, "TOP_LEFT")],
    });
    expect(html).toContain('timeline.fromTo("#ring1"');
    expect(html).not.toContain('timeline.fromTo("#ring2"');
    expect(html).toContain('timeline.fromTo("#ring3"');
    expect(html).toContain('timeline.fromTo("#ring5"');
  });

  it("registers one finite paused GSAP timeline under the composition id", () => {
    const { html } = buildOverlayComposition({ aspectRatio: "16:9", segments });
    expect(html).toContain("gsap.timeline({ paused: true })");
    expect(html).toContain("timeline.set({}, {}, 18.75);");
    expect(html).toContain("window.__timelines.main = timeline;");
    expect(html).toContain('<script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>');
  });

  it("adds the watermark on top for the whole video, only when there is one", () => {
    const withMark = buildOverlayComposition({ aspectRatio: "9:16", segments, watermark: { file: "assets/watermark.png", corner: "TOP_LEFT" } }).html;
    expect(withMark).toContain('id="watermark" class="clip watermark" src="assets/watermark.png" data-start="0" data-duration="18.75"');
    expect(withMark).toContain('data-width="1080" data-height="1920"');
    expect(buildOverlayComposition({ aspectRatio: "16:9", segments }).html).not.toContain('id="watermark"');
  });
});
