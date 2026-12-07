import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ generatedVideo: { findMany: vi.fn(), update: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ default: db }));

import { listHeyGenJobCharges } from "@/lib/heygen";
import { chargeCentsFor, chargesByJob, recordActualCosts, videoJobIds } from "@/lib/heygen/actual-cost";

// Rows shaped like HeyGen's GET /v3/requests (checked live 2026-12-05).
const row = (id: string, amount: number, extra: Record<string, unknown> = {}) => ({
  job: { id, type: "video", status: "completed" },
  charge: { amount, amount_usd: Math.round(amount * 100) / 100, unit: "credits", refunded: false, other_pools: 0 },
  ...extra,
});

function mockLog(pages: unknown[][]) {
  const fetchMock = vi.fn(async () => {
    const i = fetchMock.mock.calls.length - 1;
    return new Response(JSON.stringify({ data: pages[i], has_more: i < pages.length - 1, next_token: i < pages.length - 1 ? `t${i + 1}` : null }));
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("HEYGEN_API_KEY", "test-key");
  return fetchMock;
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("listHeyGenJobCharges", () => {
  it("reads every page, strips the -general suffix, and counts refunds as nothing", async () => {
    const fetchMock = mockLog([
      [row("aaa-general", 0.5833333), row("bbb", 4.33), { job: null, charge: null }],
      [row("ccc", 0.25, { charge: { amount: 0.25, amount_usd: 0.25, refunded: true } }), row("ddd", 0.1, { charge: null })],
    ]);
    const charges = await listHeyGenJobCharges(new Date("2026-12-01T00:00:00Z"), new Date("2026-12-05T00:00:00Z"));
    expect(charges).toEqual([
      { jobId: "aaa", usd: 0.5833333 },
      { jobId: "bbb", usd: 4.33 },
      { jobId: "ccc", usd: 0 },
    ]);
    const first = new URL((fetchMock.mock.calls[0] as unknown as [string])[0]);
    expect(first.pathname).toBe("/v3/requests");
    expect(first.searchParams.get("start_time")).toBe(String(Date.UTC(2026, 11, 1) / 1000));
    expect(first.searchParams.get("end_time")).toBe(String(Date.UTC(2026, 11, 5) / 1000));
    expect(new URL((fetchMock.mock.calls[1] as unknown as [string])[0]).searchParams.get("token")).toBe("t1");
  });
});

describe("matching charges to videos", () => {
  it("uses the video's own job, or every clip plus the HyperFrames render", () => {
    expect(videoJobIds({ heygenVideoId: "v1", hyperframesRenderId: null, overlayClips: [] })).toEqual(["v1"]);
    expect(videoJobIds({ heygenVideoId: null, hyperframesRenderId: "hf", overlayClips: [{ heygenVideoId: "c1" }, { heygenVideoId: "c2" }] })).toEqual(["c1", "c2", "hf"]);
    expect(videoJobIds({ heygenVideoId: null, hyperframesRenderId: "hf", overlayClips: [{ heygenVideoId: null }] })).toBeNull();
    expect(videoJobIds({ heygenVideoId: null, hyperframesRenderId: null, overlayClips: [] })).toBeNull();
  });

  it("adds the charges up in cents, and gives nothing unless every job is found", () => {
    const charges = chargesByJob([{ jobId: "c1", usd: 0.2 }, { jobId: "c2", usd: 0.4 }, { jobId: "hf", usd: 0.15 }]);
    expect(chargeCentsFor(["c1", "c2", "hf"], charges)).toBe(75);
    expect(chargeCentsFor(["c1", "missing"], charges)).toBeNull();
    expect(chargeCentsFor(["x"], chargesByJob([{ jobId: "x", usd: 0.0333333 }]))).toBe(3.333);
  });
});

describe("recordActualCosts", () => {
  it("stores the charge for videos found in the log and marks the rest as checked", async () => {
    const now = new Date("2026-12-05T12:00:00Z");
    db.generatedVideo.findMany.mockResolvedValue([
      { id: "found", createdAt: new Date("2026-12-05T10:00:00Z"), heygenVideoId: "hg1", hyperframesRenderId: null, overlayClips: [] },
      { id: "notyet", createdAt: new Date("2026-12-05T11:00:00Z"), heygenVideoId: "hg2", hyperframesRenderId: null, overlayClips: [] },
    ]);
    mockLog([[row("hg1-general", 0.62)]]);

    expect(await recordActualCosts(now)).toEqual({ checked: 2, recorded: 1 });
    expect(db.generatedVideo.update).toHaveBeenCalledWith({ where: { id: "found" }, data: { actualCostCents: 62, costCheckedAt: now } });
    expect(db.generatedVideo.update).toHaveBeenCalledWith({ where: { id: "notyet" }, data: { costCheckedAt: now } });
    // Only finished videos without a recorded charge are looked at.
    expect(db.generatedVideo.findMany.mock.calls[0][0].where).toMatchObject({ status: "COMPLETED", actualCostCents: null });
  });

  it("doesn't call HeyGen when there's nothing to check", async () => {
    db.generatedVideo.findMany.mockResolvedValue([]);
    const fetchMock = mockLog([[]]);
    expect(await recordActualCosts()).toEqual({ checked: 0, recorded: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
