import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { createReadStream, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import ffmpegPath from "ffmpeg-static";

const db = vi.hoisted(() => ({ generatedVideo: { findFirst: vi.fn() } }));
// The uploaded copy is read to the end and kept here, so the test can open it.
const uploaded = vi.hoisted(() => ({ files: new Map<string, Buffer>() }));
const blob = vi.hoisted(() => ({
  put: vi.fn(async (p: string, body: unknown) => {
    const chunks: Buffer[] = [];
    for await (const c of body as AsyncIterable<Buffer>) chunks.push(Buffer.from(c));
    uploaded.files.set(p, Buffer.concat(chunks));
    return { url: `https://blob.example/${p}`, downloadUrl: `https://blob.example/${p}?download=1` };
  }),
  del: vi.fn(async (url: string | string[]) => void url),
  list: vi.fn(),
}));
const rate = vi.hoisted(() => ({ checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })) }));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@vercel/blob", () => blob);
vi.mock("@/lib/rate-limit", () => rate);

import { deleteCroppedVideo, listCroppedVideos, makeCroppedVideo, removeOldCrops } from "@/lib/video-crop-server";

const ff = ffmpegPath as unknown as string;
let work: string;
let source: string;

// A real 2 s, 320 x 180 video with sound: left half red, right half blue.
beforeAll(() => {
  work = mkdtempSync(path.join(tmpdir(), "crop-test-"));
  source = path.join(work, "source.mp4");
  const r = spawnSync(ff, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "color=c=red:s=160x180:d=2,format=yuv420p",
    "-f", "lavfi", "-i", "color=c=blue:s=160x180:d=2,format=yuv420p",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
    "-filter_complex", "[0:v][1:v]hstack=inputs=2[v]",
    "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", source,
  ]);
  if (r.status !== 0) throw new Error(String(r.stderr));
}, 60_000);

afterAll(() => rmSync(work, { recursive: true, force: true }));

const video = (over: Record<string, unknown> = {}) => ({
  status: "COMPLETED",
  title: "D2LT PR",
  videoUrl: "https://heygen/plain.mp4",
  captionedVideoUrl: "https://heygen/captioned.mp4",
  durationSeconds: 2,
  ...over,
});
const run = (over: Partial<Parameters<typeof makeCroppedVideo>[0]> = {}) =>
  makeCroppedVideo({ userId: "u1", videoId: "v1", settings: { shape: "same", zoom: 1, centerX: 0.5, centerY: 0.5 }, captions: false, onProgress: () => {}, ...over });

// What ffmpeg says about a file: size, whether it has sound, and the
// average colour of its first frame as RGB.
function describeFile(file: Buffer) {
  const p = path.join(work, `check-${Math.random().toString(36).slice(2)}.mp4`);
  writeFileSync(p, file);
  const info = spawnSync(ff, ["-hide_banner", "-i", p]).stderr.toString();
  const size = info.match(/Video: [^\n]*?, (\d+)x(\d+)/);
  const px = spawnSync(ff, ["-hide_banner", "-loglevel", "error", "-i", p, "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]).stdout;
  return { width: Number(size?.[1]), height: Number(size?.[2]), hasAudio: /Audio: aac/.test(info), rgb: [...px] };
}

beforeEach(() => {
  vi.clearAllMocks();
  uploaded.files.clear();
  db.generatedVideo.findFirst.mockResolvedValue(video());
  vi.stubGlobal("fetch", vi.fn(async () => new Response(Readable.toWeb(createReadStream(source)) as ReadableStream)));
});

describe("makeCroppedVideo (real ffmpeg)", () => {
  it("crops and resizes to full 1080p, keeps the sound, and stores a day-long download", async () => {
    const progress: string[] = [];
    const result = await run({ settings: { shape: "same", zoom: 1.07, centerX: 0.5, centerY: 0.5 }, onProgress: (m) => progress.push(m) });

    expect(db.generatedVideo.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "v1", userId: "u1" } }));
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://heygen/plain.mp4");
    expect(result).toMatchObject({
      id: expect.stringMatching(/^[0-9a-f]{8}-same-107$/),
      url: expect.stringMatching(/^https:\/\/blob\.example\/crops\/u1\/v1\/[0-9a-f]{8}-same-107\/d2lt-pr-cropped\.mp4$/),
      downloadUrl: expect.stringContaining("?download=1"),
      thumbnailUrl: expect.stringMatching(/\/crops\/u1\/v1\/[0-9a-f]{8}-same-107\/thumb\.jpg$/),
      fileName: "d2lt-pr-cropped.mp4",
      shape: "same",
      zoom: 1.07,
    });
    expect(new Date(result.expiresAt).getTime() - new Date(result.createdAt).getTime()).toBe(24 * 3600_000);
    const out = describeFile(uploaded.files.get(result.url.replace("https://blob.example/", ""))!);
    // The thumbnail is a real picture.
    expect(uploaded.files.get(result.thumbnailUrl!.replace("https://blob.example/", ""))!.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(out).toMatchObject({ width: 1920, height: 1080, hasAudio: true });
    expect(progress).toEqual(["Getting your video ready...", "Cropping your video...", "Almost done..."]);
    expect(rate.checkRateLimit).toHaveBeenCalledWith(expect.objectContaining({ key: "crop:user:u1" }));
  }, 60_000);

  it("keeps the part of the picture the frame is on (a vertical crop of the blue right side)", async () => {
    const result = await run({ settings: { shape: "9:16", zoom: 1, centerX: 1, centerY: 0.5 } });
    const out = describeFile(uploaded.files.get(result.url.replace("https://blob.example/", ""))!);
    expect(out).toMatchObject({ width: 1080, height: 1920 });
    const [r, , b] = out.rgb;
    expect(b).toBeGreaterThan(150);
    expect(r).toBeLessThan(60);
  }, 60_000);

  it("crops the captioned file when captions are being watched", async () => {
    await run({ captions: true });
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("https://heygen/captioned.mp4");
  }, 60_000);

  it("refuses someone else's video, unfinished ones and long ones, before doing any work", async () => {
    db.generatedVideo.findFirst.mockResolvedValueOnce(null);
    await expect(run()).rejects.toMatchObject({ status: 404 });
    db.generatedVideo.findFirst.mockResolvedValueOnce(video({ status: "PROCESSING" }));
    await expect(run()).rejects.toMatchObject({ status: 409 });
    db.generatedVideo.findFirst.mockResolvedValueOnce(video({ durationSeconds: 700 }));
    await expect(run()).rejects.toMatchObject({ status: 422 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("stops at the hourly limit", async () => {
    rate.checkRateLimit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 600 });
    await expect(run()).rejects.toThrow("Try again in 10 minutes");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("explains, and stores nothing, when the file isn't a video", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("not a video"));
    await expect(run()).rejects.toMatchObject({ status: 422 });
    expect(blob.put).not.toHaveBeenCalled();
  }, 60_000);
});

describe("listCroppedVideos and deleteCroppedVideo", () => {
  const now = new Date("2026-12-04T12:00:00Z");
  const blobAt = (pathname: string, uploadedAt: string) => ({
    pathname,
    url: `https://b/${pathname}`,
    downloadUrl: `https://b/${pathname}?download=1`,
    uploadedAt: new Date(uploadedAt),
  });

  it("lists this video's copies from the last day, newest first, with thumbnails and labels", async () => {
    blob.list.mockResolvedValueOnce({
      blobs: [
        blobAt("crops/u1/v1/aaaaaaaa-9x16-120/promo-cropped.mp4", "2026-12-04T09:00:00Z"),
        blobAt("crops/u1/v1/aaaaaaaa-9x16-120/thumb.jpg", "2026-12-04T09:00:01Z"),
        blobAt("crops/u1/v1/bbbbbbbb-same-107/promo-cropped.mp4", "2026-12-04T11:00:00Z"),
        // Expired (more than a day old), and an odd file: both hidden.
        blobAt("crops/u1/v1/cccccccc-1x1-100/promo-cropped.mp4", "2026-12-03T10:00:00Z"),
        blobAt("crops/u1/v1/not-a-copy/x.mp4", "2026-12-04T11:00:00Z"),
      ],
      hasMore: false,
    });

    const items = await listCroppedVideos("u1", "v1", now);
    expect(blob.list.mock.calls[0][0]).toMatchObject({ prefix: "crops/u1/v1/" });
    expect(items.map((i) => i.id)).toEqual(["bbbbbbbb-same-107", "aaaaaaaa-9x16-120"]);
    expect(items[1]).toEqual({
      id: "aaaaaaaa-9x16-120",
      url: "https://b/crops/u1/v1/aaaaaaaa-9x16-120/promo-cropped.mp4",
      downloadUrl: "https://b/crops/u1/v1/aaaaaaaa-9x16-120/promo-cropped.mp4?download=1",
      thumbnailUrl: "https://b/crops/u1/v1/aaaaaaaa-9x16-120/thumb.jpg",
      fileName: "promo-cropped.mp4",
      shape: "9:16",
      zoom: 1.2,
      createdAt: "2026-12-04T09:00:00.000Z",
      expiresAt: "2026-12-05T09:00:00.000Z",
    });
    expect(items[0].thumbnailUrl).toBeNull();
  });

  it("only lists or deletes copies of your own video", async () => {
    db.generatedVideo.findFirst.mockResolvedValue(null);
    await expect(listCroppedVideos("intruder", "v1", now)).rejects.toMatchObject({ status: 404 });
    await expect(deleteCroppedVideo("intruder", "v1", "aaaaaaaa-9x16-120")).rejects.toMatchObject({ status: 404 });
    expect(blob.list).not.toHaveBeenCalled();
    expect(db.generatedVideo.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "v1", userId: "intruder" } }));
  });

  it("deletes one copy's files, and refuses anything that isn't a copy id", async () => {
    blob.list.mockResolvedValueOnce({
      blobs: [
        blobAt("crops/u1/v1/aaaaaaaa-9x16-120/promo-cropped.mp4", "2026-12-04T09:00:00Z"),
        blobAt("crops/u1/v1/aaaaaaaa-9x16-120/thumb.jpg", "2026-12-04T09:00:00Z"),
      ],
      hasMore: false,
    });
    await deleteCroppedVideo("u1", "v1", "aaaaaaaa-9x16-120");
    expect(blob.list.mock.calls[0][0]).toMatchObject({ prefix: "crops/u1/v1/aaaaaaaa-9x16-120/" });
    expect(blob.del).toHaveBeenCalledWith([
      "https://b/crops/u1/v1/aaaaaaaa-9x16-120/promo-cropped.mp4",
      "https://b/crops/u1/v1/aaaaaaaa-9x16-120/thumb.jpg",
    ]);
    await expect(deleteCroppedVideo("u1", "v1", "../../other-user")).rejects.toMatchObject({ status: 404 });
    expect(blob.list).toHaveBeenCalledTimes(1);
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
      .mockResolvedValueOnce({ blobs: [{ url: "https://b/crops/u1/x/old2.mp4", uploadedAt: new Date("2026-12-01T00:00:00Z") }], hasMore: false });

    expect(await removeOldCrops(now)).toEqual({ deleted: 2 });
    expect(blob.list.mock.calls[0][0]).toMatchObject({ prefix: "crops/" });
    expect(blob.list.mock.calls[1][0]).toMatchObject({ cursor: "c2" });
    expect(blob.del.mock.calls.flatMap((c) => c[0])).toEqual(["https://b/crops/old1.mp4", "https://b/crops/u1/x/old2.mp4"]);
  });
});
