import prisma from "@/lib/prisma";
import { listHeyGenJobCharges, type HeyGenJobCharge } from "@/lib/heygen";

// Records what HeyGen actually charged for each finished video, read from its
// request log (lib/heygen.ts listHeyGenJobCharges), so cost reports stop
// relying on per-second estimates. Run by the actual-cost cron.
//
// A video's charge is the sum of its HeyGen jobs: the video itself, or for an
// avatar-on-slides video every scene clip plus the HyperFrames render. It is
// only stored once every job has been found, so a partial sum is never shown
// as the real cost.
//
// The log keeps 90 days. A video is looked at again every half hour for two
// days after it finishes (the charge is normally there straight away); older
// videos, including the first run's backfill, get one look each.

const LOOKBACK_DAYS = 89;
const RETRY_FOR_MS = 2 * 24 * 60 * 60 * 1000;
const RETRY_EVERY_MS = 30 * 60 * 1000;
const BATCH = 200;

export function videoJobIds(video: {
  heygenVideoId: string | null;
  hyperframesRenderId: string | null;
  overlayClips: { heygenVideoId: string | null }[];
}): string[] | null {
  if (video.heygenVideoId) return [video.heygenVideoId];
  const clipIds = video.overlayClips.map((c) => c.heygenVideoId);
  if (!video.hyperframesRenderId || clipIds.length === 0 || clipIds.some((id) => !id)) return null;
  return [...(clipIds as string[]), video.hyperframesRenderId];
}

// Total charge in cents for these jobs, or null if any job isn't in the log.
export function chargeCentsFor(jobIds: string[], charges: Map<string, number>): number | null {
  let usd = 0;
  for (const id of jobIds) {
    const charge = charges.get(id);
    if (charge === undefined) return null;
    usd += charge;
  }
  return Math.round(usd * 100 * 1000) / 1000;
}

export function chargesByJob(rows: HeyGenJobCharge[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) map.set(row.jobId, (map.get(row.jobId) ?? 0) + row.usd);
  return map;
}

export async function recordActualCosts(now = new Date()): Promise<{ checked: number; recorded: number }> {
  const lookbackStart = new Date(now.getTime() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const videos = await prisma.generatedVideo.findMany({
    where: {
      status: "COMPLETED",
      actualCostCents: null,
      completedAt: { gte: lookbackStart },
      OR: [
        { costCheckedAt: null },
        { costCheckedAt: { lt: new Date(now.getTime() - RETRY_EVERY_MS) }, completedAt: { gte: new Date(now.getTime() - RETRY_FOR_MS) } },
      ],
    },
    select: {
      id: true,
      createdAt: true,
      heygenVideoId: true,
      hyperframesRenderId: true,
      overlayClips: { select: { heygenVideoId: true } },
    },
    orderBy: { completedAt: "desc" },
    take: BATCH,
  });
  if (videos.length === 0) return { checked: 0, recorded: 0 };

  // One read of the log from just before the oldest video was started.
  const oldest = Math.min(...videos.map((v) => v.createdAt.getTime()));
  const start = new Date(Math.max(oldest - 60 * 60 * 1000, lookbackStart.getTime()));
  const charges = chargesByJob(await listHeyGenJobCharges(start, now));

  let recorded = 0;
  for (const video of videos) {
    const jobIds = videoJobIds(video);
    const cents = jobIds ? chargeCentsFor(jobIds, charges) : null;
    await prisma.generatedVideo.update({
      where: { id: video.id },
      data: cents === null ? { costCheckedAt: now } : { actualCostCents: cents, costCheckedAt: now },
    });
    if (cents !== null) recorded++;
  }
  return { checked: videos.length, recorded };
}
