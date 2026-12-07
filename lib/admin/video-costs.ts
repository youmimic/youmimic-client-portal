import prisma from "@/lib/prisma";
import type { VideoEngine } from "@/app/generated/prisma/enums";

// The admin "Video costs" report (app/(admin)/admin/costs). What finished
// videos cost us: HeyGen's actual charge where the actual-cost cron has
// recorded it (lib/heygen/actual-cost.ts), otherwise the estimate saved when
// the video finished.

export const COST_PERIOD_DAYS = [7, 30, 90] as const;
export type CostPeriodDays = (typeof COST_PERIOD_DAYS)[number];

export type CostRow = { videos: number; seconds: number; costCents: number };

export type VideoCostReport = {
  since: Date;
  totals: CostRow & { withActual: number; actualCents: number; estimateForActualCents: number };
  byQuality: (CostRow & { engine: VideoEngine })[];
  byClient: (CostRow & { userId: string; client: string; email: string })[];
  recent: {
    id: string;
    completedAt: Date;
    title: string | null;
    script: string;
    client: string;
    engine: VideoEngine;
    seconds: number | null;
    costCents: number | null;
    actual: boolean;
  }[];
};

export function costCentsOf(v: { actualCostCents: number | null; estimatedCostCents: number | null }): number | null {
  return v.actualCostCents ?? v.estimatedCostCents;
}

// A user's client name: the enterprise they own or belong to, else their name.
function clientName(user: {
  name: string;
  enterprises: { name: string }[];
  enterpriseMembers: { enterprise: { name: string } }[];
}): string {
  return user.enterprises[0]?.name ?? user.enterpriseMembers[0]?.enterprise.name ?? user.name;
}

const add = (row: CostRow, seconds: number | null, cents: number | null) => {
  row.videos += 1;
  row.seconds += seconds ?? 0;
  row.costCents += cents ?? 0;
};

export async function getVideoCostReport(days: CostPeriodDays, now = new Date()): Promise<VideoCostReport> {
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const videos = await prisma.generatedVideo.findMany({
    where: { status: "COMPLETED", completedAt: { gte: since } },
    orderBy: { completedAt: "desc" },
    select: {
      id: true,
      title: true,
      script: true,
      engine: true,
      completedAt: true,
      durationSeconds: true,
      estimatedCostCents: true,
      actualCostCents: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          enterprises: { select: { name: true }, take: 1 },
          enterpriseMembers: { select: { enterprise: { select: { name: true } } }, take: 1 },
        },
      },
    },
  });

  const totals = { videos: 0, seconds: 0, costCents: 0, withActual: 0, actualCents: 0, estimateForActualCents: 0 };
  const byQuality = new Map<VideoEngine, CostRow>();
  const byClient = new Map<string, CostRow & { userId: string; client: string; email: string }>();

  for (const v of videos) {
    const cents = costCentsOf(v);
    add(totals, v.durationSeconds, cents);
    if (v.actualCostCents != null) {
      totals.withActual += 1;
      totals.actualCents += v.actualCostCents;
      totals.estimateForActualCents += v.estimatedCostCents ?? 0;
    }
    const q = byQuality.get(v.engine) ?? { videos: 0, seconds: 0, costCents: 0 };
    add(q, v.durationSeconds, cents);
    byQuality.set(v.engine, q);
    const c = byClient.get(v.user.id) ?? { userId: v.user.id, client: clientName(v.user), email: v.user.email, videos: 0, seconds: 0, costCents: 0 };
    add(c, v.durationSeconds, cents);
    byClient.set(v.user.id, c);
  }

  return {
    since,
    totals,
    byQuality: [...byQuality.entries()].map(([engine, r]) => ({ engine, ...r })).sort((a, b) => b.costCents - a.costCents),
    byClient: [...byClient.values()].sort((a, b) => b.costCents - a.costCents),
    recent: videos.slice(0, 50).map((v) => ({
      id: v.id,
      completedAt: v.completedAt ?? since,
      title: v.title,
      script: v.script,
      client: clientName(v.user),
      engine: v.engine,
      seconds: v.durationSeconds,
      costCents: costCentsOf(v),
      actual: v.actualCostCents != null,
    })),
  };
}
