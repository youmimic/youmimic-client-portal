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

import { makeCroppedVideo, removeOldCrops } from "@/lib/video-crop-server";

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
    expect(result).toEqual({
      url: expect.stringMatching(/^https:\/\/blob\.example\/crops\/u1\/\w{8}\/d2lt-pr-cropped\.mp4$/),
      downloadUrl: expect.stringContaining("?download=1"),
      fileName: "d2lt-pr-cropped.mp4",
    });
    const out = describeFile([...uploaded.files.values()][0]);
    expect(out).toMatchObject({ width: 1920, height: 1080, hasAudio: true });
    expect(progress).toEqual(["Getting your video ready...", "Cropping your video...", "Almost done..."]);
    expect(rate.checkRateLimit).toHaveBeenCalledWith(expect.objectContaining({ key: "crop:user:u1" }));
  }, 60_000);

  it("keeps the part of the picture the frame is on (a vertical crop of the blue right side)", async () => {
    await run({ settings: { shape: "9:16", zoom: 1, centerX: 1, centerY: 0.5 } });
    const out = describeFile([...uploaded.files.values()][0]);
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
