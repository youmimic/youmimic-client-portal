import { beforeEach, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";

const db = vi.hoisted(() => ({ generatedVideo: { findFirst: vi.fn() } }));
const heygen = vi.hoisted(() => ({
  createHyperFramesRender: vi.fn(async () => ({ render_id: "hf1" })),
  getHyperFramesRender: vi.fn(async () => ({ status: "completed", video_url: "https://hf/out.mp4" })),
}));
const blob = vi.hoisted(() => ({
  put: vi.fn(async (p: string) => ({ url: `https://blob.example/${p}`, downloadUrl: `https://blob.example/${p}?download=1` })),
  del: vi.fn(async (url: string | string[]) => void url),
  list: vi.fn(),
}));
const rate = vi.hoisted(() => ({ checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })) }));
const ffmpeg = vi.hoisted(() => ({
  runFfmpeg: vi.fn(async () => ({ code: 1, stderr: "  Duration: 00:00:08.04, start: 0\n    Stream #0:0: Video: h264 (High), yuv420p, 1920x1080, 25 fps" })),
}));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/heygen", () => heygen);
vi.mock("@vercel/blob", () => blob);
vi.mock("@/lib/rate-limit", () => rate);
vi.mock("@/lib/backgrounds/renditions", () => ffmpeg);

import { CropError, makeCroppedVideo, removeOldCrops } from "@/lib/video-crop-server";

const video = (over: Record<string, unknown> = {}) => ({
  status: "COMPLETED",
  title: "D2LT PR",
  videoUrl: "https://heygen/plain.mp4",
  captionedVideoUrl: "https://heygen/captioned.mp4",
  durationSeconds: 8,
  ...over,
});
const settings = { shape: "same" as const, zoom: 1.07, centerX: 0.5, centerY: 0.5 };
const run = (over: Partial<Parameters<typeof makeCroppedVideo>[0]> = {}) =>
  makeCroppedVideo({ userId: "u1", videoId: "v1", settings, captions: false, onProgress: () => {}, pollMs: 0, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  db.generatedVideo.findFirst.mockResolvedValue(video());
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));
});

describe("makeCroppedVideo", () => {
  it("renders the crop with the video and its sound, stores a day-long download, and tidies up", async () => {
    const progress: string[] = [];
    const result = await (run({ onProgress: (m) => progress.push(m) }));

    expect(db.generatedVideo.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "v1", userId: "u1" } }));
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://heygen/plain.mp4");
    const [zipPath, zipBuffer] = blob.put.mock.calls[0] as unknown as [string, Buffer];
    expect(zipPath).toMatch(/^crops\/tmp\/.+\.zip$/);
    const zip = await JSZip.loadAsync(zipBuffer);
    const html = await zip.file("index.html")!.async("string");
    expect(html).toContain("left: -67px; top: -38px; width: 2054px; height: 1156px;");
    expect(html).toContain('data-duration="8.04"');
    expect(zip.file("assets/source.mp4")).not.toBeNull();
    expect(heygen.createHyperFramesRender).toHaveBeenCalledWith(expect.objectContaining({ aspectRatio: "16:9", resolution: "1080p" }));

    expect(result).toEqual({
      url: expect.stringMatching(/^https:\/\/blob\.example\/crops\/u1\/\w{8}\/d2lt-pr-cropped\.mp4$/),
      downloadUrl: expect.stringContaining("?download=1"),
      fileName: "d2lt-pr-cropped.mp4",
    });
    expect(blob.del).toHaveBeenCalledWith(expect.stringMatching(/crops\/tmp\/.+\.zip$/));
    expect(progress).toEqual(["Getting your video ready...", "Cropping your video...", "Almost done..."]);
    expect(rate.checkRateLimit).toHaveBeenCalledWith(expect.objectContaining({ key: "crop:user:u1" }));
  });

  it("crops the captioned file when captions are being watched", async () => {
    await (run({ captions: true }));
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://heygen/captioned.mp4");
  });

  it("refuses someone else's video, unfinished ones and long ones, before doing any work", async () => {
    db.generatedVideo.findFirst.mockResolvedValueOnce(null);
    await expect(run()).rejects.toMatchObject({ status: 404 });
    db.generatedVideo.findFirst.mockResolvedValueOnce(video({ status: "PROCESSING" }));
    await expect(run()).rejects.toMatchObject({ status: 409 });
    db.generatedVideo.findFirst.mockResolvedValueOnce(video({ durationSeconds: 700 }));
    await expect(run()).rejects.toMatchObject({ status: 422 });
    expect(fetch).not.toHaveBeenCalled();
    expect(heygen.createHyperFramesRender).not.toHaveBeenCalled();
  });

  it("stops at the hourly limit", async () => {
    rate.checkRateLimit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 600 });
    await expect(run()).rejects.toThrow("Try again in 10 minutes");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("deletes the render files even when the render fails", async () => {
    heygen.getHyperFramesRender.mockResolvedValueOnce({ status: "failed", video_url: null } as never);
    await expect((run())).rejects.toBeInstanceOf(CropError);
    expect(blob.del).toHaveBeenCalledWith(expect.stringMatching(/crops\/tmp\/.+\.zip$/));
    expect(blob.put).toHaveBeenCalledTimes(1); // no cropped copy stored
  });
});

describe("removeOldCrops", () => {
  it("deletes cropped copies older than a day, across pages, and keeps newer ones", async () => {
    const now = new Date("2026-12-03T12:00:00Z");
    blob.list
      .mockResolvedValueOnce({
        blobs: [
          { url: "https://b/crops/old1.mp4", uploadedAt: new Date("2026-12-02T10:00:00Z") },
          { url: "https://b/crops/new.mp4", uploadedAt: new Date("2026-12-03T09:00:00Z") },
        ],
        hasMore: true,
        cursor: "c2",
      })
      .mockResolvedValueOnce({ blobs: [{ url: "https://b/crops/tmp/old.zip", uploadedAt: new Date("2026-12-01T00:00:00Z") }], hasMore: false });

    expect(await removeOldCrops(now)).toEqual({ deleted: 2 });
    expect(blob.list.mock.calls[0][0]).toMatchObject({ prefix: "crops/" });
    expect(blob.list.mock.calls[1][0]).toMatchObject({ cursor: "c2" });
    expect(blob.del.mock.calls.flatMap((c) => c[0])).toEqual(["https://b/crops/old1.mp4", "https://b/crops/tmp/old.zip"]);
  });
});
