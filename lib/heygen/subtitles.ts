import prisma from "@/lib/prisma";
import { getHeyGenVideoStatus } from "@/lib/heygen";
import { videoTitle } from "@/lib/video-display";

// "Download subtitles (.srt)". Every render asks HeyGen for a subtitle file
// (lib/heygen.ts SUBTITLES_ONLY); older videos only have one when captions
// were switched on. HeyGen's link expires (about 7 days), so a fresh one is
// fetched on each request instead of being stored. Avatar-on-slides videos
// have none: they aren't a single HeyGen video (heygenVideoId is null).

export type SubtitleFile = { srt: string; fileName: string };

async function ownVideo(userId: string, videoId: string) {
  return prisma.generatedVideo.findFirst({
    where: { id: videoId, userId },
    select: { status: true, heygenVideoId: true, title: true, script: true },
  });
}

// HeyGen's current subtitle link for a video, or null when there's none.
async function subtitleUrl(userId: string, videoId: string): Promise<{ url: string; name: string } | null> {
  const video = await ownVideo(userId, videoId);
  if (!video || video.status !== "COMPLETED" || !video.heygenVideoId) return null;
  try {
    const remote = await getHeyGenVideoStatus(video.heygenVideoId);
    return remote.subtitle_url ? { url: remote.subtitle_url, name: videoTitle(video) } : null;
  } catch {
    // The video may have been removed from HeyGen; treat it as no subtitles.
    return null;
  }
}

export async function hasSubtitles(userId: string, videoId: string): Promise<boolean> {
  return (await subtitleUrl(userId, videoId)) !== null;
}

export async function subtitleFile(userId: string, videoId: string): Promise<SubtitleFile | null> {
  const found = await subtitleUrl(userId, videoId);
  if (!found) return null;
  const res = await fetch(found.url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) return null;
  return { srt: await res.text(), fileName: `${subtitleFileName(found.name)}.srt` };
}

// A safe file name from the video's title.
export function subtitleFileName(title: string): string {
  const base = title
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60)
    .toLowerCase();
  return base || "subtitles";
}
