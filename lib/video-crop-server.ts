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

// One cropped copy, as listed in the dialog. Stored as
//   crops/<user>/<video>/<id>/<name>.mp4  and  .../<id>/thumb.jpg
// where <id> is "<random>-<shape>-<zoom %>" (e.g. "a1b2c3d4-9x16-120"), so a
// listing can label each copy without reading anything else.
export type CropItem = {
  id: string;
  url: string;
  downloadUrl: string;
  thumbnailUrl: string | null;
  fileName: string;
  shape: CropSettings["shape"];
  zoom: number;
  createdAt: string;
  expiresAt: string;
};

const SHAPE_CODE: Record<CropSettings["shape"], string> = { same: "same", "16:9": "16x9", "9:16": "9x16", "1:1": "1x1", "4:5": "4x5" };
const CROP_ID = /^[0-9a-f]{8}-(same|16x9|9x16|1x1|4x5)-(\d{3})$/;

function cropIdFor(settings: CropSettings): string {
  return `${randomUUID().replace(/-/g, "").slice(0, 8)}-${SHAPE_CODE[settings.shape]}-${String(Math.round(settings.zoom * 100)).padStart(3, "0")}`;
}

function parseCropId(id: string): { shape: CropSettings["shape"]; zoom: number } | null {
  const m = id.match(CROP_ID);
  if (!m) return null;
  const shape = (Object.keys(SHAPE_CODE) as CropSettings["shape"][]).find((k) => SHAPE_CODE[k] === m[1]);
  return shape ? { shape, zoom: Number(m[2]) / 100 } : null;
}

const folderFor = (userId: string, videoId: string) => `${CROP_PREFIX}${userId}/${videoId}/`;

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
}): Promise<CropItem> {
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
    const id = cropIdFor(settings);
    const folder = `${folderFor(userId, videoId)}${id}/`;
    const stored = await put(`${folder}${fileName}`, createReadStream(output), {
      access: "public",
      contentType: "video/mp4",
      multipart: size > 50 * 1024 * 1024,
    });
    // A small picture for the "recent copies" list. Not worth failing over.
    let thumbnailUrl: string | null = null;
    const thumb = path.join(dir, "thumb.jpg");
    const t = await runFfmpeg(["-hide_banner", "-loglevel", "error", "-y", "-ss", "0.5", "-i", output, "-frames:v", "1", "-vf", "scale=-2:240", "-q:v", "4", thumb]);
    if (t.code === 0) {
      thumbnailUrl = (await put(`${folder}thumb.jpg`, createReadStream(thumb), { access: "public", contentType: "image/jpeg" })).url;
    }
    const now = Date.now();
    return {
      id,
      url: stored.url,
      downloadUrl: stored.downloadUrl,
      thumbnailUrl,
      fileName,
      shape: settings.shape,
      zoom: Math.round(settings.zoom * 100) / 100,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + KEEP_MS).toISOString(),
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function assertOwnVideo(userId: string, videoId: string): Promise<void> {
  const video = await prisma.generatedVideo.findFirst({ where: { id: videoId, userId }, select: { id: true } });
  if (!video) throw new CropError("We couldn't find that video.", 404);
}

async function listFolder(prefix: string) {
  const blobs: { url: string; downloadUrl: string; pathname: string; uploadedAt: Date }[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    blobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return blobs;
}

// This video's copies that are still available (made in the last day),
// newest first. Older ones are hidden even before the daily clean-up runs.
export async function listCroppedVideos(userId: string, videoId: string, now: Date = new Date()): Promise<CropItem[]> {
  await assertOwnVideo(userId, videoId);
  const folder = folderFor(userId, videoId);
  const byId = new Map<string, { video?: (typeof blobs)[number]; thumb?: (typeof blobs)[number] }>();
  const blobs = await listFolder(folder);
  for (const b of blobs) {
    const [id, name] = b.pathname.slice(folder.length).split("/");
    if (!id || !name || !parseCropId(id)) continue;
    const entry = byId.get(id) ?? {};
    if (name === "thumb.jpg") entry.thumb = b;
    else if (name.endsWith(".mp4")) entry.video = b;
    byId.set(id, entry);
  }
  const items: CropItem[] = [];
  for (const [id, { video, thumb }] of byId) {
    if (!video) continue;
    const created = new Date(video.uploadedAt).getTime();
    if (created + KEEP_MS <= now.getTime()) continue;
    const parsed = parseCropId(id)!;
    items.push({
      id,
      url: video.url,
      downloadUrl: video.downloadUrl,
      thumbnailUrl: thumb?.url ?? null,
      fileName: video.pathname.split("/").pop()!,
      shape: parsed.shape,
      zoom: parsed.zoom,
      createdAt: new Date(created).toISOString(),
      expiresAt: new Date(created + KEEP_MS).toISOString(),
    });
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// Deletes one copy (its video and thumbnail) before it would expire.
export async function deleteCroppedVideo(userId: string, videoId: string, cropId: string): Promise<void> {
  if (!parseCropId(cropId)) throw new CropError("We couldn't find that copy.", 404);
  await assertOwnVideo(userId, videoId);
  const blobs = await listFolder(`${folderFor(userId, videoId)}${cropId}/`);
  if (blobs.length === 0) throw new CropError("That copy has already gone.", 404);
  await del(blobs.map((b) => b.url));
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
