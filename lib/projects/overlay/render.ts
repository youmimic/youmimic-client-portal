import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { del, put } from "@vercel/blob";
import prisma from "@/lib/prisma";
import type { Prisma } from "@/app/generated/prisma/client";
import type { VideoEngine, VideoGenerationStatus } from "@/app/generated/prisma/enums";
import {
  createHeyGenStudioVideo,
  createHyperFramesRender,
  deleteHeyGenVideo,
  getHeyGenVideoStatus,
  getHyperFramesRender,
  HeyGenApiError,
  type HeyGenEngine,
  type HeyGenStudioScene,
} from "@/lib/heygen";
import { estimatedCostCents } from "@/lib/heygen/pricing";
import { reconcileCredits, releaseReservationForVideo } from "@/lib/usage/ledger";
import { runFfmpeg } from "@/lib/backgrounds/renditions";
import {
  buildOverlayComposition,
  type OverlayAspectRatio,
  type OverlayCorner,
  type OverlayPosition,
  type OverlaySegment,
  type OverlaySize,
} from "@/lib/projects/overlay/composition";

// Avatar on slides (picture in picture). A project with avatarOverlay on is
// rendered in three steps instead of one studio job:
//   1. clips: one one-scene studio job per Slide or Avatar scene (the avatar
//      speaking that scene's narration), a few at a time;
//   2. compose: once every clip is ready, the clips, slides and any silent
//      media are zipped with a HyperFrames page (composition.ts) and sent
//      to the provider's HyperFrames renderer;
//   3. finish: the MP4 is copied to Blob (the provider's links are short-
//      lived), credits are settled on the avatar seconds, and the clips are
//      deleted from the provider.
// Proven end to end with a real two-slide render on 2026-11-30 (two Neil
// clips plus one HyperFrames render, about $0.13 in total).
//
// advanceOverlayVideo is safe to call any number of times: the clip webhook
// calls it straight away, and the per-minute cron (api/internal/videos/
// overlay) is the backstop and the only thing that polls the HyperFrames
// render, whose webhook format isn't documented.

export type SlideAvatarDisplay = "BUBBLE" | "HIDDEN" | "FULL_SCREEN";

// Each slide's placement is resolved (scene setting, else the project's) when
// the render is requested, so the layout alone says what the video shows.
export type OverlayLayoutScene =
  | { order: number; kind: "SLIDE"; slideUrl: string; display: SlideAvatarDisplay; position: OverlayPosition; size: OverlaySize }
  | { order: number; kind: "AVATAR" }
  | { order: number; kind: "IMAGE"; mediaUrl: string; durationSeconds: number }
  | { order: number; kind: "VIDEO"; mediaUrl: string };

export type OverlayLayout = {
  aspectRatio: OverlayAspectRatio;
  watermark: { url: string; corner: OverlayCorner } | null;
  scenes: OverlayLayoutScene[];
  // The uploaded composition zip, deleted once the render is done.
  zipUrl?: string;
};

export type OverlayClipRequest = {
  scene: Extract<HeyGenStudioScene, { kind: "avatar" }>;
  engine: HeyGenEngine;
  aspectRatio: string;
  resolution?: string;
  title?: string;
};

// Clips rendering at once per video. The provider doesn't publish a
// concurrency limit, so this stays modest.
export const MAX_RENDERING_CLIPS = 6;
// A clip that hasn't finished in this long fails the video.
const CLIP_TIMEOUT_MS = 45 * 60 * 1000;
// Compose claimed but no render id after this long: the run died; try again.
const COMPOSE_STALE_MS = 15 * 60 * 1000;
// The whole video, start to finish.
const VIDEO_TIMEOUT_MS = 3 * 60 * 60 * 1000;
const DOWNLOAD_TIMEOUT_MS = 120_000;

export function heygenCallbackUrl(): string | undefined {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!appUrl || appUrl.includes("localhost")) return undefined; // the provider can't reach a local URL
  return `${appUrl}/api/webhooks/heygen`;
}

const IN_PROGRESS: VideoGenerationStatus[] = ["PENDING", "PROCESSING"];

type VideoRow = {
  id: string;
  userId: string;
  status: VideoGenerationStatus;
  engine: VideoEngine;
  resolution: string | null;
  title: string | null;
  createdAt: Date;
  overlayLayout: Prisma.JsonValue;
  hyperframesRenderId: string | null;
  composeStartedAt: Date | null;
  overlayClips: {
    id: string;
    order: number;
    request: Prisma.JsonValue;
    status: "QUEUED" | "RENDERING" | "READY" | "FAILED";
    heygenVideoId: string | null;
    durationSeconds: number | null;
    error: string | null;
    updatedAt: Date;
  }[];
};

export type AdvanceResult = "waiting" | "composing" | "rendering" | "completed" | "failed" | "done";

export async function advanceOverlayVideo(videoId: string, now: Date = new Date()): Promise<AdvanceResult> {
  const video = (await prisma.generatedVideo.findUnique({
    where: { id: videoId },
    select: {
      id: true,
      userId: true,
      status: true,
      engine: true,
      resolution: true,
      title: true,
      createdAt: true,
      overlayLayout: true,
      hyperframesRenderId: true,
      composeStartedAt: true,
      overlayClips: { orderBy: { order: "asc" } },
    },
  })) as VideoRow | null;
  if (!video || !video.overlayLayout || !IN_PROGRESS.includes(video.status)) return "done";

  if (now.getTime() - video.createdAt.getTime() > VIDEO_TIMEOUT_MS) {
    return failVideo(video, "The video took too long to make. Please try again.");
  }

  if (video.hyperframesRenderId) return pollRender(video, video.hyperframesRenderId, now);

  // 1. Check clips that are rendering.
  for (const clip of video.overlayClips) {
    if (clip.status !== "RENDERING" || !clip.heygenVideoId) continue;
    let remote;
    try {
      remote = await getHeyGenVideoStatus(clip.heygenVideoId);
    } catch {
      continue; // try again next time
    }
    if (remote.status === "completed") {
      clip.status = "READY";
      clip.durationSeconds = remote.duration ?? null;
      await prisma.overlayClip.update({ where: { id: clip.id }, data: { status: "READY", durationSeconds: clip.durationSeconds } });
    } else if (remote.status === "failed") {
      const message = remote.error?.message ?? "The provider couldn't render this scene.";
      await prisma.overlayClip.update({ where: { id: clip.id }, data: { status: "FAILED", error: message.slice(0, 500) } });
      return failVideo(video, `Scene ${clip.order} couldn't be rendered: ${message}`);
    } else if (now.getTime() - clip.updatedAt.getTime() > CLIP_TIMEOUT_MS) {
      await prisma.overlayClip.update({ where: { id: clip.id }, data: { status: "FAILED", error: "Timed out" } });
      return failVideo(video, `Scene ${clip.order} took too long to render. Please try again.`);
    }
  }
  if (video.overlayClips.some((c) => c.status === "FAILED")) {
    return failVideo(video, "One of the scenes couldn't be rendered. Please try again.");
  }

  // 2. Start more clips, a few at a time.
  const rendering = video.overlayClips.filter((c) => c.status === "RENDERING").length;
  const toStart = video.overlayClips.filter((c) => c.status === "QUEUED").slice(0, Math.max(0, MAX_RENDERING_CLIPS - rendering));
  for (const clip of toStart) {
    const request = clip.request as unknown as OverlayClipRequest;
    try {
      const { video_id } = await createHeyGenStudioVideo({
        scenes: [request.scene],
        engine: request.engine,
        callbackUrl: heygenCallbackUrl(),
        title: request.title,
        aspectRatio: request.aspectRatio,
        resolution: request.resolution,
      });
      clip.status = "RENDERING";
      await prisma.overlayClip.update({ where: { id: clip.id }, data: { status: "RENDERING", heygenVideoId: video_id } });
    } catch (err) {
      const message = err instanceof HeyGenApiError || err instanceof Error ? err.message : "Couldn't start the scene";
      await prisma.overlayClip.update({ where: { id: clip.id }, data: { status: "FAILED", error: message.slice(0, 500) } });
      return failVideo(video, `Scene ${clip.order} couldn't be started: ${message}`);
    }
  }

  if (!video.overlayClips.every((c) => c.status === "READY")) return "waiting";

  // 3. Every clip is ready: compose, once.
  const staleBefore = new Date(now.getTime() - COMPOSE_STALE_MS);
  const claimed = await prisma.generatedVideo.updateMany({
    where: {
      id: video.id,
      status: { in: IN_PROGRESS },
      hyperframesRenderId: null,
      OR: [{ composeStartedAt: null }, { composeStartedAt: { lt: staleBefore } }],
    },
    data: { composeStartedAt: now },
  });
  if (claimed.count === 0) return "composing";

  try {
    await compose(video);
    return "rendering";
  } catch (err) {
    console.error(`Composing overlay video ${video.id} failed:`, err);
    return failVideo(video, err instanceof Error ? err.message : "Couldn't put the video together.");
  }
}

async function download(url: string): Promise<{ buffer: Buffer; contentType: string }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  return { buffer: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "" };
}

const EXT_BY_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

function extensionFor(contentType: string, url: string, fallback: string): string {
  const byType = EXT_BY_TYPE[contentType.split(";")[0].trim().toLowerCase()];
  if (byType) return byType;
  const fromUrl = path.extname(new URL(url).pathname).slice(1).toLowerCase();
  return /^[a-z0-9]{2,4}$/.test(fromUrl) ? fromUrl : fallback;
}

// A silent video scene plays at its own length, which only ffmpeg can tell.
async function mediaDurationSeconds(buffer: Buffer): Promise<number> {
  const dir = await mkdtemp(path.join(tmpdir(), "overlay-media-"));
  try {
    const file = path.join(dir, "in");
    await writeFile(file, buffer);
    const { stderr } = await runFfmpeg(["-hide_banner", "-i", file]);
    const m = stderr.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (!m) throw new Error("Couldn't read the length of a video scene.");
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function compose(video: VideoRow): Promise<void> {
  const layout = video.overlayLayout as unknown as OverlayLayout;
  const clipsByOrder = new Map(video.overlayClips.map((c) => [c.order, c]));
  const zip = new JSZip();
  const segments: OverlaySegment[] = [];

  for (const scene of layout.scenes) {
    if (scene.kind === "SLIDE" || scene.kind === "AVATAR") {
      const clip = clipsByOrder.get(scene.order);
      if (!clip?.heygenVideoId) throw new Error(`Scene ${scene.order} has no clip.`);
      // Fresh link: the provider's URLs are signed and expire.
      const remote = await getHeyGenVideoStatus(clip.heygenVideoId);
      if (!remote.video_url) throw new Error(`Scene ${scene.order}'s clip has no file.`);
      const clipFile = `assets/clip${scene.order}.mp4`;
      zip.file(clipFile, (await download(remote.video_url)).buffer);
      const duration = clip.durationSeconds ?? remote.duration ?? 0;
      if (!(duration > 0)) throw new Error(`Scene ${scene.order}'s clip has no length.`);
      if (scene.kind === "SLIDE" && scene.display !== "FULL_SCREEN") {
        const slide = await download(scene.slideUrl);
        const slideFile = `assets/slide${scene.order}.${extensionFor(slide.contentType, scene.slideUrl, "png")}`;
        zip.file(slideFile, slide.buffer);
        segments.push(
          scene.display === "HIDDEN"
            ? { kind: "voice", slideFile, clipFile, duration }
            : { kind: "bubble", slideFile, clipFile, duration, position: scene.position, size: scene.size },
        );
      } else {
        // An avatar scene, or a slide set to show the avatar full screen.
        segments.push({ kind: "avatar", clipFile, duration });
      }
    } else if (scene.kind === "IMAGE") {
      const media = await download(scene.mediaUrl);
      const file = `assets/media${scene.order}.${extensionFor(media.contentType, scene.mediaUrl, "png")}`;
      zip.file(file, media.buffer);
      segments.push({ kind: "image", file, duration: scene.durationSeconds });
    } else {
      const media = await download(scene.mediaUrl);
      const file = `assets/media${scene.order}.${extensionFor(media.contentType, scene.mediaUrl, "mp4")}`;
      zip.file(file, media.buffer);
      segments.push({ kind: "video", file, duration: await mediaDurationSeconds(media.buffer) });
    }
  }

  let watermark: { file: string; corner: OverlayCorner } | null = null;
  if (layout.watermark) {
    const wm = await download(layout.watermark.url);
    const file = `assets/watermark.${extensionFor(wm.contentType, layout.watermark.url, "png")}`;
    zip.file(file, wm.buffer);
    watermark = { file, corner: layout.watermark.corner };
  }

  const { html } = buildOverlayComposition({
    aspectRatio: layout.aspectRatio,
    segments,
    watermark,
  });
  zip.file("index.html", html);
  const zipBuffer = await zip.generateAsync({ type: "nodebuffer", compression: "STORE" });

  // Public but unguessable, and deleted as soon as the render is done.
  const uploaded = await put(`overlay-renders/${video.id}-${randomUUID()}.zip`, zipBuffer, {
    access: "public",
    contentType: "application/zip",
    multipart: zipBuffer.length > 50 * 1024 * 1024,
  });
  const { render_id } = await createHyperFramesRender({
    projectUrl: uploaded.url,
    aspectRatio: layout.aspectRatio,
    resolution: "1080p",
    title: video.title ?? undefined,
  });
  await prisma.generatedVideo.update({
    where: { id: video.id },
    data: {
      hyperframesRenderId: render_id,
      overlayLayout: { ...layout, zipUrl: uploaded.url } as unknown as Prisma.InputJsonValue,
    },
  });
}

async function pollRender(video: VideoRow, renderId: string, now: Date): Promise<AdvanceResult> {
  let render;
  try {
    render = await getHyperFramesRender(renderId);
  } catch {
    return "rendering"; // try again next time
  }
  if (render.status === "failed") {
    return failVideo(video, render.failure_message ? `The final video couldn't be made: ${render.failure_message}` : "The final video couldn't be made.");
  }
  if (render.status !== "completed" || !render.video_url) return "rendering";

  const stamp = randomUUID();
  const file = await download(render.video_url);
  const stored = await put(`videos/${video.userId}/${video.id}-${stamp}.mp4`, file.buffer, {
    access: "public",
    contentType: "video/mp4",
    multipart: file.buffer.length > 50 * 1024 * 1024,
  });
  let thumbnailUrl: string | null = null;
  if (render.thumbnail_url) {
    try {
      const thumb = await download(render.thumbnail_url);
      const ext = extensionFor(thumb.contentType, render.thumbnail_url, "jpg");
      thumbnailUrl = (
        await put(`videos/${video.userId}/${video.id}-${stamp}.${ext}`, thumb.buffer, {
          access: "public",
          contentType: thumb.contentType || "image/jpeg",
        })
      ).url;
    } catch {
      // A missing thumbnail isn't worth failing a finished video over.
    }
  }

  // Credits are for the avatar's speaking time: what the provider charges
  // for. The HyperFrames step itself costs cents (one 8 s test: ~$0.01-0.03).
  const avatarSeconds = video.overlayClips.reduce((sum, c) => sum + (c.durationSeconds ?? 0), 0);
  const updated = await prisma.generatedVideo.updateMany({
    where: { id: video.id, status: { in: IN_PROGRESS } },
    data: {
      status: "COMPLETED",
      videoUrl: stored.url,
      thumbnailUrl,
      completedAt: now,
      durationSeconds: render.duration ?? avatarSeconds,
      estimatedCostCents: estimatedCostCents(video.engine, avatarSeconds, video.resolution),
    },
  });
  if (updated.count === 0) {
    // Someone else finished (or failed) it first; drop this copy.
    await del([stored.url, ...(thumbnailUrl ? [thumbnailUrl] : [])]).catch(() => {});
    return "done";
  }
  await reconcileCredits({ videoId: video.id, engine: video.engine, actualDurationSeconds: avatarSeconds });
  await cleanUp(video);
  return "completed";
}

async function failVideo(video: VideoRow, message: string): Promise<AdvanceResult> {
  const updated = await prisma.generatedVideo.updateMany({
    where: { id: video.id, status: { in: IN_PROGRESS } },
    data: { status: "FAILED", errorMessage: message.slice(0, 1000), completedAt: new Date() },
  });
  if (updated.count === 0) return "done";
  await releaseReservationForVideo(video.id);
  await cleanUp(video);
  return "failed";
}

// Best effort: the provider's per-scene clips and our composition zip are
// only needed until the final video exists (or the render is given up on).
async function cleanUp(video: VideoRow): Promise<void> {
  for (const clip of video.overlayClips) {
    if (clip.heygenVideoId) await deleteHeyGenVideo(clip.heygenVideoId).catch(() => {});
  }
  const fresh = await prisma.generatedVideo.findUnique({ where: { id: video.id }, select: { overlayLayout: true } });
  const zipUrl = (fresh?.overlayLayout as unknown as OverlayLayout | null)?.zipUrl;
  if (zipUrl) await del(zipUrl).catch(() => {});
}

export type OverlayRunResult = { checked: number; completed: number; failed: number; inProgress: number };

// The cron's job: move every avatar-on-slides video along. Stops picking up
// new videos once its time budget is spent; the next run carries on.
export async function processOverlayRenders(budgetMs = 600_000, now: Date = new Date()): Promise<OverlayRunResult> {
  const started = Date.now();
  const videos = await prisma.generatedVideo.findMany({
    where: { status: { in: IN_PROGRESS }, overlayClips: { some: {} } },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  const result: OverlayRunResult = { checked: 0, completed: 0, failed: 0, inProgress: 0 };
  for (const { id } of videos) {
    if (Date.now() - started > budgetMs) break;
    result.checked += 1;
    const r = await advanceOverlayVideo(id, now);
    if (r === "completed") result.completed += 1;
    else if (r === "failed") result.failed += 1;
    else if (r !== "done") result.inProgress += 1;
  }
  return result;
}
