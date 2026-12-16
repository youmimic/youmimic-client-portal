import prisma from "@/lib/prisma";
import type { VideoEngine } from "@/app/generated/prisma/client";
import { resolutionAllowed } from "@/lib/validations/video";

// A client's video quality (engine) and resolution defaults are whatever they
// used for their most recent video (owner's decision, 2026-12-16): picking a
// different engine or resolution once makes it the starting choice for the
// next Avatar Studio video and the next new project. Read from the latest
// GeneratedVideo row (both values are stored on every video), so there is no
// separate setting to keep in sync. Null = never made a video, which keeps
// the app's own defaults (Standard quality, provider resolution).
export type LastUsedVideoSettings = { engine: VideoEngine; resolution: string | null };

type Db = Pick<typeof prisma, "generatedVideo">;

export async function lastUsedVideoSettings(userId: string, db: Db = prisma): Promise<LastUsedVideoSettings | null> {
  const latest = await db.generatedVideo.findFirst({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { engine: true, resolution: true },
  });
  if (!latest) return null;
  // Drop a resolution the engine can no longer be asked for (rules change,
  // e.g. Avatar 6 is 1080p only), rather than start the form invalid.
  const resolution =
    latest.resolution && resolutionAllowed(latest.engine.toLowerCase(), latest.resolution) ? latest.resolution : null;
  return { engine: latest.engine, resolution };
}
