import { put } from "@vercel/blob";
import prisma from "@/lib/prisma";
import { BACKGROUND_LIMITS, BackgroundMediaError, type BackgroundMediaData } from "@/lib/backgrounds/media";

// Free stock backgrounds from Pixabay (https://pixabay.com/api/docs/, read
// 2026-11-28). Their rules, and how this module follows them:
//  - free key, 100 requests / 60 s per key, "requests must be cached for 24
//    hours": every request goes through fetch with a 24 h revalidate, so
//    identical searches never reach Pixabay twice in a day;
//  - "permanent hotlinking of images ... is not allowed ... download them to
//    your server first" (videos may be embedded, storing is recommended):
//    search thumbnails are shown directly (allowed for "temporarily
//    displaying search results"), but a picked item is downloaded into our
//    own storage before it's used;
//  - "show your users where the images and videos are from" in search
//    results: the picker shows the credit;
//  - commercial use allowed, no attribution needed in the video; standalone
//    redistribution and implying endorsement by recognisable people or
//    brands are not. Backgrounds are only ever composited into videos.
// The key stays on the server; without one the feature reports itself off.

const API = "https://pixabay.com/api/";
const CACHE_SECONDS = 24 * 60 * 60;
const PER_PAGE = 24;
// Pixabay tags that mean the camera itself moves.
export const MOVING_CAMERA_TAGS = /\b(drone|aerial|driving|walking|flying|fly ?through|pov|handheld|tracking shot|road trip)\b/i;

export type StockKind = "IMAGE" | "VIDEO";

export type StockItem = {
  id: string;
  kind: StockKind;
  // Shown in the picker only (temporary display of search results).
  thumbUrl: string;
  // Videos only: the smallest file, played muted on hover so people can see
  // whether the camera moves before picking (Pixabay allows embedding videos).
  previewVideoUrl: string | null;
  width: number;
  height: number;
  durationSeconds: number | null;
  contributor: string;
  pageUrl: string;
};

export function pixabayConfigured(): boolean {
  return !!process.env.PIXABAY_API_KEY;
}

function apiKey(): string {
  const key = process.env.PIXABAY_API_KEY;
  if (!key) throw new BackgroundMediaError("Free backgrounds aren't set up yet.");
  return key;
}

type PixabayImageHit = {
  id: number;
  pageURL: string;
  user: string;
  previewURL: string;
  webformatURL: string;
  largeImageURL: string;
  fullHDURL?: string;
  imageWidth: number;
  imageHeight: number;
};
type PixabayVideoFile = { url: string; width: number; height: number; size: number; thumbnail: string };
type PixabayVideoHit = {
  id: number;
  pageURL: string;
  user: string;
  tags?: string;
  duration: number;
  videos: { large: PixabayVideoFile; medium: PixabayVideoFile; small: PixabayVideoFile; tiny: PixabayVideoFile };
};

async function pixabayGet<T>(kind: StockKind, params: Record<string, string>): Promise<{ totalHits: number; hits: T[] }> {
  const url = new URL(kind === "VIDEO" ? `${API}videos/` : API);
  url.searchParams.set("key", apiKey());
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, { next: { revalidate: CACHE_SECONDS }, signal: AbortSignal.timeout(15000) });
  } catch {
    throw new BackgroundMediaError("Couldn't reach the free background library. Please try again.");
  }
  if (res.status === 429) throw new BackgroundMediaError("The free background library is busy. Try again in a minute.");
  if (!res.ok) throw new BackgroundMediaError("The free background library didn't respond. Please try again.");
  return (await res.json()) as { totalHits: number; hits: T[] };
}

function imageItem(h: PixabayImageHit): StockItem {
  return { id: String(h.id), kind: "IMAGE", thumbUrl: h.webformatURL || h.previewURL, previewVideoUrl: null, width: h.imageWidth, height: h.imageHeight, durationSeconds: null, contributor: h.user, pageUrl: h.pageURL };
}

function videoItem(h: PixabayVideoHit): StockItem {
  const best = h.videos.medium?.url ? h.videos.medium : h.videos.small;
  return {
    id: String(h.id),
    kind: "VIDEO",
    thumbUrl: h.videos.tiny?.thumbnail || best.thumbnail,
    previewVideoUrl: h.videos.tiny?.url || h.videos.small?.url || null,
    width: best.width,
    height: best.height,
    durationSeconds: h.duration,
    contributor: h.user,
    pageUrl: h.pageURL,
  };
}

export async function searchStock(kind: StockKind, query: string, page = 1): Promise<{ items: StockItem[]; hasMore: boolean }> {
  const q = query.trim().slice(0, 100);
  const common = { q, safesearch: "true", per_page: String(PER_PAGE), page: String(Math.max(1, Math.min(page, 20))), order: "popular" };
  if (kind === "IMAGE") {
    const data = await pixabayGet<PixabayImageHit>("IMAGE", { ...common, image_type: "photo", orientation: "horizontal", min_width: "1280" });
    return { items: data.hits.map(imageItem), hasMore: page * PER_PAGE < data.totalHits };
  }
  const data = await pixabayGet<PixabayVideoHit>("VIDEO", { ...common, video_type: "film", min_width: "1280" });
  // A moving camera looks odd behind a still avatar, so clips tagged as
  // drone, driving, walking or handheld shots are left out. Tags aren't
  // complete, so the picker also previews clips and explains what to pick.
  const steady = data.hits.filter((h) => !MOVING_CAMERA_TAGS.test(h.tags ?? ""));
  return { items: steady.map(videoItem), hasMore: page * PER_PAGE < data.totalHits };
}

// The file to download for a picked item: the largest image this key may
// fetch (1920 px with full API access, otherwise 1280 px), or the 1080p video
// (720p if the 1080p file is over our size limit).
function pickFile(kind: StockKind, hit: PixabayImageHit | PixabayVideoHit): { url: string; contentType: string; ext: string } {
  if (kind === "IMAGE") {
    const h = hit as PixabayImageHit;
    return { url: h.fullHDURL || h.largeImageURL, contentType: "image/jpeg", ext: "jpg" };
  }
  const v = (hit as PixabayVideoHit).videos;
  const max = BACKGROUND_LIMITS.VIDEO.maxBytes;
  const choice = [v.medium, v.small, v.tiny].find((f) => f?.url && f.size > 0 && f.size <= max);
  if (!choice) throw new BackgroundMediaError("That video is too large to use as a background. Pick another one.");
  return { url: choice.url, contentType: "video/mp4", ext: "mp4" };
}

// Copies a picked item into the user's own background folder and records it
// (with where it came from). Looked up again by id on the server, so a client
// can never make us download an arbitrary URL. Picking the same item twice
// reuses the first copy.
export async function importStock(userId: string, kind: StockKind, id: string): Promise<BackgroundMediaData> {
  if (!/^\d{1,12}$/.test(id)) throw new BackgroundMediaError("That background couldn't be found.");
  const existing = await prisma.backgroundMedia.findFirst({
    where: { userId, source: "pixabay", sourceId: id, kind },
    select: { id: true, kind: true, url: true, contentType: true, sizeBytes: true },
  });
  if (existing) return existing;

  const data = await pixabayGet<PixabayImageHit | PixabayVideoHit>(kind, { id });
  const hit = data.hits[0];
  if (!hit) throw new BackgroundMediaError("That background is no longer available. Pick another one.");
  const file = pickFile(kind, hit);

  let res: Response;
  try {
    res = await fetch(file.url, { signal: AbortSignal.timeout(90000) });
  } catch {
    throw new BackgroundMediaError("Couldn't download that background. Please try again.");
  }
  if (!res.ok) throw new BackgroundMediaError("Couldn't download that background. Please try again.");
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > BACKGROUND_LIMITS[kind].maxBytes) throw new BackgroundMediaError("That background is too large. Pick another one.");

  const blob = await put(`backgrounds/${userId}/pixabay-${id}.${file.ext}`, buffer, {
    access: "public",
    contentType: file.contentType,
    addRandomSuffix: true,
  });
  return prisma.backgroundMedia.create({
    data: {
      userId,
      kind,
      url: blob.url,
      contentType: file.contentType,
      sizeBytes: buffer.length,
      source: "pixabay",
      sourceId: id,
      sourceUrl: hit.pageURL,
      sourceCredit: hit.user,
    },
    select: { id: true, kind: true, url: true, contentType: true, sizeBytes: true },
  });
}
