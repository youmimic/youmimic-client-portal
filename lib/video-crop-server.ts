import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { del, list, put } from "@vercel/blob";
import prisma from "@/lib/prisma";
import { runFfmpeg } from "@/lib/backgrounds/renditions";
import { checkRateLimit } from "@/lib/rate-limit";
import { cropFileName, cropFilter, MAX_CROP_SECONDS, type CropSettings } from "@/lib/video-crop";

// "Crop and download video" (lib/video-crop.ts has the shared maths). A
// cropped copy is made on request with our own ffmpeg (no provider involved)
// and kept for a day only, as a download: the finished video is never
// changed. The work runs inside one request (app/api/dashboard/videos/[id]/
// crop, up to 800 s), which reports progress as it goes.

export class CropError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "CropError";
  }
}

// Each crop is a few minutes of server time at most; this keeps it fair.
const CROPS_PER_HOUR = 10;
const DOWNLOAD_TIMEOUT_MS = 3 * 60 * 1000;
// Two Vercel CPUs encode 1080p at roughly 2-3x real time, so a 10-minute video
// takes about 3-5 minutes; this is the hard stop, inside the request's 800 s.
const ENCODE_TIMEOUT_MS = 9 * 60 * 1000;
const KEEP_MS = 24 * 60 * 60 * 1000;
export const CROP_PREFIX = "crops/";

export type CropResult = { downloadUrl: string; url: string; fileName: string };

async function probe(file: string): Promise<{ width: number; height: number; duration: number }> {
  const { stderr } = await runFfmpeg(["-hide_banner", "-i", file]);
  const d = stderr.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
  const s = stderr.match(/Video: [^\n]*?, (\d{2,5})x(\d{2,5})/);
  if (!d || !s) throw new CropError("We couldn't read this video. Please try again.", 422);
  return { width: Number(s[1]), height: Number(s[2]), duration: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) };
}

export async function makeCroppedVideo(params: {
  userId: string;
  videoId: string;
  settings: CropSettings;
  captions: boolean;
  onProgress: (message: string) => void;
}): Promise<CropResult> {
  const { userId, videoId, settings, onProgress } = params;

  const video = await prisma.generatedVideo.findFirst({
    where: { id: videoId, userId },
    select: { status: true, title: true, videoUrl: true, captionedVideoUrl: true, durationSeconds: true },
  });
  if (!video) throw new CropError("We couldn't find that video.", 404);
  const sourceUrl = params.captions && video.captionedVideoUrl ? video.captionedVideoUrl : video.videoUrl;
  if (video.status !== "COMPLETED" || !sourceUrl) throw new CropError("This video isn't ready yet.", 409);
  if (video.durationSeconds && video.durationSeconds > MAX_CROP_SECONDS) {
    throw new CropError("Videos up to 10 minutes long can be cropped for now.", 422);
  }

  const limit = await checkRateLimit({ key: `crop:user:${userId}`, limit: CROPS_PER_HOUR, windowMs: 60 * 60 * 1000 });
  if (!limit.allowed) {
    throw new CropError(`You've made a lot of cropped copies just now. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} minutes.`, 429);
  }

  // Working files live in a temporary folder that's always removed.
  const dir = await mkdtemp(path.join(tmpdir(), "crop-"));
  try {
    onProgress("Getting your video ready...");
    const input = path.join(dir, "in.mp4");
    const res = await fetch(sourceUrl, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!res.ok || !res.body) throw new CropError("We couldn't open this video. Try 'Refresh link', then crop again.", 502);
    // Straight to disk, so a long video isn't held in memory.
    await pipeline(Readable.fromWeb(res.body as WebReadableStream), createWriteStream(input));
    const info = await probe(input);
    if (info.duration > MAX_CROP_SECONDS) throw new CropError("Videos up to 10 minutes long can be cropped for now.", 422);

    onProgress("Cropping your video...");
    const output = path.join(dir, "out.mp4");
    const { filter } = cropFilter(info.width, info.height, settings);
    const { code, stderr } = await runFfmpeg(
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-i", input,
        "-map", "0:v:0", "-map", "0:a?",
        "-vf", filter,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        // The sound is copied as it is.
        "-c:a", "copy",
        "-movflags", "+faststart",
        output,
      ],
      ENCODE_TIMEOUT_MS,
    );
    if (code !== 0) {
      console.error(`Cropping video ${videoId} failed (ffmpeg ${code}): ${stderr.slice(-500)}`);
      throw new CropError(code === null ? "Cropping took too long. Try a shorter video." : "We couldn't crop this video. Please try again.", 502);
    }

    onProgress("Almost done...");
    const { size } = await stat(output);
    const fileName = `${cropFileName(video.title)}.mp4`;
    const stored = await put(`${CROP_PREFIX}${userId}/${randomUUID().slice(0, 8)}/${fileName}`, createReadStream(output), {
      access: "public",
      contentType: "video/mp4",
      multipart: size > 50 * 1024 * 1024,
    });
    return { downloadUrl: stored.downloadUrl, url: stored.url, fileName };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Daily clean-up: cropped copies are only
// kept for a day.
export async function removeOldCrops(now: Date = new Date()): Promise<{ deleted: number }> {
  const cutoff = now.getTime() - KEEP_MS;
  let cursor: string | undefined;
  let deleted = 0;
  do {
    const page = await list({ prefix: CROP_PREFIX, cursor, limit: 1000 });
    const old = page.blobs.filter((b) => new Date(b.uploadedAt).getTime() < cutoff).map((b) => b.url);
    if (old.length > 0) {
      await del(old);
      deleted += old.length;
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return { deleted };
}
