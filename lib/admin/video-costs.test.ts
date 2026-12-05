import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ generatedVideo: { findMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { canViewVideoCosts } from "@/lib/admin/rbac";
import { costCentsOf, getVideoCostReport } from "@/lib/admin/video-costs";

const user = (id: string, name: string, enterprise?: string) => ({
  id,
  name,
  email: `${id}@x.com`,
  enterprises: enterprise ? [{ name: enterprise }] : [],
  enterpriseMembers: [],
});
const video = (id: string, over: Record<string, unknown>) => ({
  id,
  title: id,
  script: "Hi",
  engine: "AVATAR_III",
  completedAt: new Date("2026-12-04T00:00:00Z"),
  durationSeconds: 60,
  estimatedCostCents: 60,
  actualCostCents: null,
  user: user("u1", "Neil", "D2 Legal"),
  ...over,
});

beforeEach(() => vi.clearAllMocks());

describe("video cost report", () => {
  it("uses HeyGen's charge where known, else the estimate", () => {
    expect(costCentsOf({ actualCostCents: 68.3, estimatedCostCents: 63 })).toBe(68.3);
    expect(costCentsOf({ actualCostCents: null, estimatedCostCents: 63 })).toBe(63);
  });

  it("totals finished videos by quality and by client, highest spend first", async () => {
    db.generatedVideo.findMany.mockResolvedValue([
      video("a", { actualCostCents: 70 }),
      video("b", { engine: "AVATAR_6", durationSeconds: 30, estimatedCostCents: 300, actualCostCents: 330, user: user("u2", "Sam") }),
      video("c", {}),
    ]);
    const now = new Date("2026-12-05T00:00:00Z");
    const report = await getVideoCostReport(30, now);

    expect(db.generatedVideo.findMany.mock.calls[0][0].where).toEqual({ status: "COMPLETED", completedAt: { gte: new Date("2026-11-05T00:00:00Z") } });
    expect(report.totals).toEqual({ videos: 3, seconds: 150, costCents: 460, withActual: 2, actualCents: 400, estimateForActualCents: 360 });
    expect(report.byQuality.map((r) => [r.engine, r.costCents])).toEqual([["AVATAR_6", 330], ["AVATAR_III", 130]]);
    expect(report.byClient.map((r) => [r.client, r.costCents])).toEqual([["Sam", 330], ["D2 Legal", 130]]);
    expect(report.recent.map((r) => [r.id, r.costCents, r.actual])).toEqual([["a", 70, true], ["b", 330, true], ["c", 60, false]]);
  });

  it("is open to every admin role, not to clients", () => {
    expect(canViewVideoCosts("BILLING_ADMIN")).toBe(true);
    expect(canViewVideoCosts("SUPER_ADMIN")).toBe(true);
    expect(canViewVideoCosts(null)).toBe(false);
  });
});
