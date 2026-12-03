import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { del, list, put } from "@vercel/blob";
import prisma from "@/lib/prisma";
import { createHyperFramesRender, getHyperFramesRender } from "@/lib/heygen";
import { runFfmpeg } from "@/lib/backgrounds/renditions";
import { checkRateLimit } from "@/lib/rate-limit";
import { buildCropComposition, cropFileName, MAX_CROP_SECONDS, type CropSettings } from "@/lib/video-crop";

// "Crop and download video" (lib/video-crop.ts has the shared maths). A
// cropped copy is made on request and kept for a day only, as a download:
// the finished video is never changed. The work runs inside one request
// (app/api/dashboard/videos/[id]/crop), which reports progress as it goes.

export class CropError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "CropError";
  }
}

// Kept low: each crop is a render on the provider's side.
const CROPS_PER_HOUR = 10;
const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const RENDER_TIMEOUT_MS = 11 * 60 * 1000;
const POLL_MS = 4000;
const KEEP_MS = 24 * 60 * 60 * 1000;
export const CROP_PREFIX = "crops/";

export type CropResult = { downloadUrl: string; url: string; fileName: string };

async function probe(file: Buffer): Promise<{ width: number; height: number; duration: number }> {
  const dir = await mkdtemp(path.join(tmpdir(), "crop-"));
  try {
    const input = path.join(dir, "in.mp4");
    await writeFile(input, file);
    const { stderr } = await runFfmpeg(["-hide_banner", "-i", input]);
    const d = stderr.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
    const s = stderr.match(/Video: [^\n]*?, (\d{2,5})x(\d{2,5})/);
    if (!d || !s) throw new CropError("We couldn't read this video. Please try again.", 422);
    return { width: Number(s[1]), height: Number(s[2]), duration: Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function makeCroppedVideo(params: {
  userId: string;
  videoId: string;
  settings: CropSettings;
  captions: boolean;
  onProgress: (message: string) => void;
  // How often to check the render (tests use 0).
  pollMs?: number;
}): Promise<CropResult> {
  const { userId, videoId, settings, onProgress, pollMs = POLL_MS } = params;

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

  onProgress("Getting your video ready...");
  const res = await fetch(sourceUrl, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new CropError("We couldn't open this video. Try 'Refresh link', then crop again.", 502);
  const source = Buffer.from(await res.arrayBuffer());
  const info = await probe(source);
  if (info.duration > MAX_CROP_SECONDS) throw new CropError("Videos up to 10 minutes long can be cropped for now.", 422);

  const { html, aspect } = buildCropComposition({
    sourceWidth: info.width,
    sourceHeight: info.height,
    settings,
    durationSeconds: info.duration,
    file: "assets/source.mp4",
  });
  const zip = new JSZip();
  zip.file("index.html", html);
  zip.file("assets/source.mp4", source);
  const zipBuffer = await zip.generateAsync({ type: "nodebuffer", compression: "STORE" });

  // Public but unguessable, and deleted as soon as the render is done.
  const project = await put(`${CROP_PREFIX}tmp/${randomUUID()}.zip`, zipBuffer, {
    access: "public",
    contentType: "application/zip",
    multipart: zipBuffer.length > 50 * 1024 * 1024,
  });
  try {
    onProgress("Cropping your video...");
    const { render_id } = await createHyperFramesRender({
      projectUrl: project.url,
      aspectRatio: aspect,
      resolution: "1080p",
      title: `Cropped: ${video.title ?? "video"}`.slice(0, 200),
    });

    const started = Date.now();
    let render;
    for (;;) {
      await new Promise((r) => setTimeout(r, pollMs));
      try {
        render = await getHyperFramesRender(render_id);
      } catch {
        continue; // a blip; try again next time
      }
      if (render.status === "completed" || render.status === "failed") break;
      if (Date.now() - started > RENDER_TIMEOUT_MS) throw new CropError("Cropping took too long. Please try again.", 504);
    }
    if (render.status !== "completed" || !render.video_url) {
      throw new CropError("We couldn't crop this video. Please try again.", 502);
    }

    onProgress("Almost done...");
    const out = await fetch(render.video_url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!out.ok) throw new CropError("We couldn't save the cropped video. Please try again.", 502);
    const file = Buffer.from(await out.arrayBuffer());
    const fileName = `${cropFileName(video.title)}.mp4`;
    const stored = await put(`${CROP_PREFIX}${userId}/${randomUUID().slice(0, 8)}/${fileName}`, file, {
      access: "public",
      contentType: "video/mp4",
      multipart: file.length > 50 * 1024 * 1024,
    });
    return { downloadUrl: stored.downloadUrl, url: stored.url, fileName };
  } finally {
    await del(project.url).catch(() => {});
  }
}

// Daily clean-up: cropped copies (and any left-over render files) are only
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
