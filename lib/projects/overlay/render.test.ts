import { beforeEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";

const db = vi.hoisted(() => ({
  generatedVideo: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  overlayClip: { update: vi.fn() },
}));
const heygen = vi.hoisted(() => ({
  createHeyGenStudioVideo: vi.fn(),
  createHyperFramesRender: vi.fn(async () => ({ render_id: "hf1" })),
  deleteHeyGenVideo: vi.fn(async (id: string) => void id),
  getHeyGenVideoStatus: vi.fn(),
  getHyperFramesRender: vi.fn(),
}));
const blob = vi.hoisted(() => ({
  put: vi.fn(async (p: string) => ({ url: `https://blob.example/${p}` })),
  del: vi.fn(async () => {}),
}));
const ledger = vi.hoisted(() => ({ reconcileCredits: vi.fn(), releaseReservationForVideo: vi.fn() }));
const ffmpeg = vi.hoisted(() => ({ runFfmpeg: vi.fn(async () => ({ code: 1, stderr: "  Duration: 00:00:06.50, start: 0" })) }));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@vercel/blob", () => blob);
vi.mock("@/lib/usage/ledger", () => ledger);
vi.mock("@/lib/backgrounds/renditions", () => ffmpeg);
vi.mock("@/lib/heygen", async (orig) => ({ ...(await orig<typeof import("@/lib/heygen")>()), ...heygen }));

import { advanceOverlayVideo, MAX_RENDERING_CLIPS, processOverlayRenders } from "@/lib/projects/overlay/render";

const now = new Date("2026-11-30T10:00:00Z");
const clipRequest = (order: number) => ({
  scene: { kind: "avatar", avatarId: "look-neil", script: `Scene ${order}`, voiceId: "v1", voiceLocale: null },
  engine: "avatar_iii",
  aspectRatio: "16:9",
  title: `Deck, scene ${order}`,
});
const clip = (order: number, over: Record<string, unknown> = {}) => ({
  id: `c${order}`,
  order,
  request: clipRequest(order),
  status: "QUEUED",
  heygenVideoId: null,
  durationSeconds: null,
  error: null,
  updatedAt: new Date(now.getTime() - 60_000),
  ...over,
});
const layout = {
  aspectRatio: "16:9",
  watermark: null,
  scenes: [
    { order: 1, kind: "SLIDE", slideUrl: "https://blob.example/slides/1.png", display: "BUBBLE", position: "CENTER_LEFT", size: "SMALL" },
    { order: 2, kind: "AVATAR" },
    { order: 3, kind: "VIDEO", mediaUrl: "https://media.example/clip.mp4" },
  ],
};
const video = (over: Record<string, unknown> = {}) => ({
  id: "gv1",
  userId: "u1",
  status: "PROCESSING",
  engine: "AVATAR_III",
  resolution: null,
  title: "Deck",
  createdAt: new Date(now.getTime() - 5 * 60_000),
  overlayLayout: layout,
  hyperframesRenderId: null,
  composeStartedAt: null,
  overlayClips: [clip(1), clip(2)],
  ...over,
});
const clipUpdates = () => db.overlayClip.update.mock.calls.map((c) => ({ id: c[0].where.id, ...c[0].data }));

beforeEach(() => {
  vi.clearAllMocks();
  db.generatedVideo.updateMany.mockResolvedValue({ count: 1 });
  db.generatedVideo.update.mockResolvedValue({});
  db.overlayClip.update.mockResolvedValue({});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": url.includes(".png") ? "image/png" : "video/mp4" } })),
  );
});

describe("advanceOverlayVideo: clips", () => {
  it("starts queued clips a few at a time as one-scene studio jobs", async () => {
    db.generatedVideo.findUnique.mockResolvedValue(video({ overlayClips: Array.from({ length: 9 }, (_, i) => clip(i + 1)) }));
    let n = 0;
    heygen.createHeyGenStudioVideo.mockImplementation(async () => ({ video_id: `hg${++n}` }));

    expect(await advanceOverlayVideo("gv1", now)).toBe("waiting");
    expect(heygen.createHeyGenStudioVideo).toHaveBeenCalledTimes(MAX_RENDERING_CLIPS);
    expect(heygen.createHeyGenStudioVideo.mock.calls[0][0]).toMatchObject({
      scenes: [clipRequest(1).scene],
      engine: "avatar_iii",
      aspectRatio: "16:9",
      title: "Deck, scene 1",
    });
    expect(clipUpdates()[0]).toEqual({ id: "c1", status: "RENDERING", heygenVideoId: "hg1" });
  });

  it("marks finished clips ready with their length, and keeps waiting for the rest", async () => {
    db.generatedVideo.findUnique.mockResolvedValue(
      video({ overlayClips: [clip(1, { status: "RENDERING", heygenVideoId: "hg1" }), clip(2, { status: "RENDERING", heygenVideoId: "hg2" })] }),
    );
    heygen.getHeyGenVideoStatus
      .mockResolvedValueOnce({ status: "completed", duration: 4.2, video_url: "https://heygen/1.mp4" })
      .mockResolvedValueOnce({ status: "processing", duration: null, video_url: null });

    expect(await advanceOverlayVideo("gv1", now)).toBe("waiting");
    expect(clipUpdates()).toEqual([{ id: "c1", status: "READY", durationSeconds: 4.2 }]);
    expect(heygen.createHyperFramesRender).not.toHaveBeenCalled();
  });

  it("fails the whole video when a clip fails: credits back, clips deleted", async () => {
    db.generatedVideo.findUnique
      .mockResolvedValueOnce(video({ overlayClips: [clip(1, { status: "RENDERING", heygenVideoId: "hg1" }), clip(2, { status: "RENDERING", heygenVideoId: "hg2" })] }))
      .mockResolvedValue({ overlayLayout: layout });
    heygen.getHeyGenVideoStatus.mockResolvedValueOnce({ status: "failed", error: { message: "Avatar not found" } });

    expect(await advanceOverlayVideo("gv1", now)).toBe("failed");
    expect(db.generatedVideo.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: "gv1", status: { in: ["PENDING", "PROCESSING"] } },
      data: { status: "FAILED", errorMessage: "Scene 1 couldn't be rendered: Avatar not found" },
    });
    expect(ledger.releaseReservationForVideo).toHaveBeenCalledWith("gv1");
    expect(heygen.deleteHeyGenVideo.mock.calls.map((c) => c[0]).sort()).toEqual(["hg1", "hg2"]);
  });

  it("fails the video when the provider refuses to start a clip", async () => {
    db.generatedVideo.findUnique.mockResolvedValueOnce(video()).mockResolvedValue({ overlayLayout: layout });
    heygen.createHeyGenStudioVideo.mockRejectedValueOnce(new Error("Voice not found"));

    expect(await advanceOverlayVideo("gv1", now)).toBe("failed");
    expect(clipUpdates()[0]).toMatchObject({ id: "c1", status: "FAILED", error: "Voice not found" });
    expect(ledger.releaseReservationForVideo).toHaveBeenCalledWith("gv1");
  });

  it("gives up on a video that has run far too long", async () => {
    db.generatedVideo.findUnique.mockResolvedValueOnce(video({ createdAt: new Date(now.getTime() - 4 * 3600_000) })).mockResolvedValue({ overlayLayout: layout });
    expect(await advanceOverlayVideo("gv1", now)).toBe("failed");
    expect(heygen.createHeyGenStudioVideo).not.toHaveBeenCalled();
  });

  it("leaves finished and non-overlay videos alone", async () => {
    db.generatedVideo.findUnique.mockResolvedValueOnce(video({ status: "COMPLETED" }));
    expect(await advanceOverlayVideo("gv1", now)).toBe("done");
    db.generatedVideo.findUnique.mockResolvedValueOnce(video({ overlayLayout: null }));
    expect(await advanceOverlayVideo("gv1", now)).toBe("done");
    expect(db.generatedVideo.updateMany).not.toHaveBeenCalled();
  });
});

describe("advanceOverlayVideo: compose", () => {
  const ready = () =>
    video({
      overlayClips: [
        clip(1, { status: "READY", heygenVideoId: "hg1", durationSeconds: 4 }),
        clip(2, { status: "READY", heygenVideoId: "hg2", durationSeconds: 3 }),
      ],
    });

  it("zips the clips, slide and media with the page, and sends it to HyperFrames once", async () => {
    db.generatedVideo.findUnique.mockResolvedValue(ready());
    heygen.getHeyGenVideoStatus.mockImplementation(async (id: string) => ({ status: "completed", video_url: `https://heygen/${id}.mp4`, duration: 4 }));

    expect(await advanceOverlayVideo("gv1", now)).toBe("rendering");

    // Claimed first, so two runs can't both compose.
    expect(db.generatedVideo.updateMany.mock.calls[0][0].where).toMatchObject({ id: "gv1", hyperframesRenderId: null });
    const [zipPath, zipBuffer, zipOpts] = blob.put.mock.calls[0] as unknown as [string, Buffer, Record<string, unknown>];
    expect(zipPath).toMatch(/^overlay-renders\/gv1-.+\.zip$/);
    expect(zipOpts).toMatchObject({ access: "public", contentType: "application/zip" });
    const zip = await JSZip.loadAsync(zipBuffer);
    expect(Object.values(zip.files).filter((f) => !f.dir).map((f) => f.name).sort()).toEqual(["assets/clip1.mp4", "assets/clip2.mp4", "assets/media3.mp4", "assets/slide1.png", "index.html"]);
    const html = await zip.file("index.html")!.async("string");
    // 4 s slide + 3 s avatar + the silent video's own 6.5 s (read by ffmpeg).
    expect(html).toContain('data-duration="13.5"');
    // The slide's own placement made it into the page.
    expect(html).toMatch(/id="avatar1" class="bubble" style="left: 65px; top: \d+px; width: 292px; height: 292px;"/);

    expect(heygen.createHyperFramesRender).toHaveBeenCalledWith({ projectUrl: expect.stringMatching(/overlay-renders\/gv1-/), aspectRatio: "16:9", resolution: "1080p", title: "Deck" });
    expect(db.generatedVideo.update.mock.calls[0][0].data).toMatchObject({ hyperframesRenderId: "hf1", overlayLayout: { zipUrl: expect.stringContaining("overlay-renders/") } });
  });

  it("shows a hidden slide's voice only, and a full-screen slide's avatar instead of the slide", async () => {
    db.generatedVideo.findUnique.mockResolvedValue(
      video({
          overlayLayout: {
            ...layout,
            scenes: [
              { order: 1, kind: "SLIDE", slideUrl: "https://blob.example/slides/1.png", display: "HIDDEN", position: "BOTTOM_RIGHT", size: "MEDIUM" },
              { order: 2, kind: "SLIDE", slideUrl: "https://blob.example/slides/2.png", display: "FULL_SCREEN", position: "BOTTOM_RIGHT", size: "MEDIUM" },
            ],
          },
          overlayClips: ready().overlayClips,
        }),
    );
    heygen.getHeyGenVideoStatus.mockImplementation(async (id: string) => ({ status: "completed", video_url: `https://heygen/${id}.mp4`, duration: 4 }));

    expect(await advanceOverlayVideo("gv1", now)).toBe("rendering");
    const zip = await JSZip.loadAsync((blob.put.mock.calls[0] as unknown as [string, Buffer])[1]);
    // The full-screen slide's image isn't needed at all.
    expect(Object.values(zip.files).filter((f) => !f.dir).map((f) => f.name).sort()).toEqual(["assets/clip1.mp4", "assets/clip2.mp4", "assets/slide1.png", "index.html"]);
    const html = await zip.file("index.html")!.async("string");
    expect(html).toContain('id="avatar1" class="voice"');
    expect(html).toContain('id="avatar2" class="full"');
    expect(html).not.toContain('class="clip ring"');
  });

  it("does nothing when another run already claimed the compose step", async () => {
    db.generatedVideo.findUnique.mockResolvedValue(ready());
    db.generatedVideo.updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await advanceOverlayVideo("gv1", now)).toBe("composing");
    expect(blob.put).not.toHaveBeenCalled();
    expect(heygen.createHyperFramesRender).not.toHaveBeenCalled();
  });
});

describe("advanceOverlayVideo: finish", () => {
  const rendering = () =>
    video({
      hyperframesRenderId: "hf1",
      overlayLayout: { ...layout, zipUrl: "https://blob.example/overlay-renders/gv1-x.zip" },
      overlayClips: [
        clip(1, { status: "READY", heygenVideoId: "hg1", durationSeconds: 4 }),
        clip(2, { status: "READY", heygenVideoId: "hg2", durationSeconds: 3.5 }),
      ],
    });

  it("stores the finished video, settles credits on the avatar seconds, and cleans up", async () => {
    db.generatedVideo.findUnique.mockResolvedValueOnce(rendering()).mockResolvedValue({ overlayLayout: rendering().overlayLayout });
    heygen.getHyperFramesRender.mockResolvedValue({ status: "completed", video_url: "https://hf/out.mp4", thumbnail_url: "https://hf/thumb.png", duration: 14 });

    expect(await advanceOverlayVideo("gv1", now)).toBe("completed");
    expect(blob.put.mock.calls[0][0]).toMatch(/^videos\/u1\/gv1-.+\.mp4$/);
    expect(db.generatedVideo.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: "gv1", status: { in: ["PENDING", "PROCESSING"] } },
      data: { status: "COMPLETED", videoUrl: expect.stringMatching(/videos\/u1\/gv1-/), thumbnailUrl: expect.stringMatching(/\.png$/), durationSeconds: 14 },
    });
    expect(ledger.reconcileCredits).toHaveBeenCalledWith({ videoId: "gv1", engine: "AVATAR_III", actualDurationSeconds: 7.5 });
    expect(heygen.deleteHeyGenVideo.mock.calls.map((c) => c[0]).sort()).toEqual(["hg1", "hg2"]);
    expect(blob.del).toHaveBeenCalledWith("https://blob.example/overlay-renders/gv1-x.zip");
  });

  it("keeps waiting while HyperFrames is still rendering", async () => {
    db.generatedVideo.findUnique.mockResolvedValue(rendering());
    heygen.getHyperFramesRender.mockResolvedValue({ status: "rendering" });
    expect(await advanceOverlayVideo("gv1", now)).toBe("rendering");
    expect(db.generatedVideo.updateMany).not.toHaveBeenCalled();
  });

  it("fails the video, with the reason, when the HyperFrames render fails", async () => {
    db.generatedVideo.findUnique.mockResolvedValueOnce(rendering()).mockResolvedValue({ overlayLayout: rendering().overlayLayout });
    heygen.getHyperFramesRender.mockResolvedValue({ status: "failed", failure_message: "Asset missing" });
    expect(await advanceOverlayVideo("gv1", now)).toBe("failed");
    expect(db.generatedVideo.updateMany.mock.calls[0][0].data).toMatchObject({ status: "FAILED", errorMessage: "The final video couldn't be made: Asset missing" });
    expect(ledger.releaseReservationForVideo).toHaveBeenCalledWith("gv1");
  });

  it("drops its copy when another run finished the video first", async () => {
    db.generatedVideo.findUnique.mockResolvedValue(rendering());
    db.generatedVideo.updateMany.mockResolvedValueOnce({ count: 0 });
    heygen.getHyperFramesRender.mockResolvedValue({ status: "completed", video_url: "https://hf/out.mp4", thumbnail_url: null, duration: 14 });
    expect(await advanceOverlayVideo("gv1", now)).toBe("done");
    expect(blob.del).toHaveBeenCalledWith([expect.stringMatching(/videos\/u1\/gv1-.+\.mp4$/)]);
    expect(ledger.reconcileCredits).not.toHaveBeenCalled();
  });
});

describe("processOverlayRenders", () => {
  it("moves every in-progress avatar-on-slides video along", async () => {
    db.generatedVideo.findMany.mockResolvedValue([{ id: "gv1" }, { id: "gv2" }]);
    db.generatedVideo.findUnique.mockResolvedValueOnce(video()).mockResolvedValueOnce(video({ id: "gv2", status: "COMPLETED" }));
    heygen.createHeyGenStudioVideo.mockResolvedValue({ video_id: "hgx" });

    expect(await processOverlayRenders(600_000, now)).toEqual({ checked: 2, completed: 0, failed: 0, inProgress: 1 });
    expect(db.generatedVideo.findMany.mock.calls[0][0].where).toEqual({ status: { in: ["PENDING", "PROCESSING"] }, overlayClips: { some: {} } });
  });
});
