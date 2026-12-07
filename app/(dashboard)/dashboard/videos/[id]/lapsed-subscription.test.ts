import { beforeEach, describe, expect, it, vi } from "vitest";

// The latest render of a project normally opens the project editor, which
// needs an active subscription. Without one, the video's own page is shown
// read-only instead, so the person can still watch and download it.
const m = vi.hoisted(() => ({
  session: { user: { id: "u1", hasActiveSubscription: true, adminRole: null as string | null, clientModeEnabled: false } },
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
  findFirst: vi.fn(),
  findMany: vi.fn(async () => []),
}));
vi.mock("@/auth", () => ({ auth: async () => m.session }));
vi.mock("next/navigation", () => ({ redirect: m.redirect, notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/lib/prisma", () => ({ default: { generatedVideo: { findFirst: m.findFirst, findMany: m.findMany } } }));
vi.mock("@/lib/heygen/generate-video", () => ({ refreshIfInProgress: vi.fn() }));
vi.mock("@/components/dashboard/video/video-detail", () => ({ VideoDetail: () => null }));
vi.mock("next/link", () => ({ default: () => null }));

import VideoPage from "@/app/(dashboard)/dashboard/videos/[id]/page";

const video = {
  id: "v2", userId: "u1", projectId: "p1", status: "COMPLETED", script: "Hi", title: "Launch", avatarId: "a1",
  engine: "AVATAR_III", videoUrl: "https://v", captionedVideoUrl: null, thumbnailUrl: null, errorMessage: null,
  createdAt: new Date(), completedAt: new Date(), durationSeconds: 10, estimatedCostCents: 1, aspectRatio: null,
  resolution: null, voiceId: null, voiceName: null, avatarLookId: null,
  avatar: { id: "a1", name: "Neil" }, project: { id: "p1", title: "Launch" },
};

async function render(videoId: string, latestId: string) {
  m.findFirst.mockImplementation(async (args: { where: { id?: string } }) => (args.where.id ? { ...video, id: videoId } : { id: latestId }));
  const page = await VideoPage({ params: Promise.resolve({ id: videoId }), searchParams: Promise.resolve({}) });
  // Find the VideoDetail element's props in the returned tree.
  const find = (node: unknown): Record<string, unknown> | null => {
    if (!node || typeof node !== "object") return null;
    const el = node as { props?: { video?: unknown; children?: unknown } };
    if (el.props?.video) return el.props as Record<string, unknown>;
    const kids = el.props?.children;
    for (const k of Array.isArray(kids) ? kids : [kids]) {
      const hit = find(k);
      if (hit) return hit;
    }
    return null;
  };
  return (find(page)?.video as { project: Record<string, unknown> }).project;
}

beforeEach(() => {
  vi.clearAllMocks();
  m.session.user.hasActiveSubscription = true;
  m.session.user.adminRole = null;
});

describe("project videos and the subscription", () => {
  it("opens the project editor for the latest render with an active subscription", async () => {
    await expect(render("v2", "v2")).rejects.toThrow("REDIRECT /dashboard/videos/projects/p1");
  });

  it("shows the latest render on its own page without one", async () => {
    m.session.user.hasActiveSubscription = false;
    expect(await render("v2", "v2")).toEqual({ id: "p1", title: "Launch", isCurrent: true, canOpen: false, currentHref: "/dashboard/videos/v2" });
    expect(m.redirect).not.toHaveBeenCalled();
  });

  it("points an earlier render's 'current version' at the latest render's page without one", async () => {
    m.session.user.hasActiveSubscription = false;
    expect(await render("v1", "v2")).toMatchObject({ isCurrent: false, currentHref: "/dashboard/videos/v2" });
    m.session.user.hasActiveSubscription = true;
    expect(await render("v1", "v2")).toMatchObject({ isCurrent: false, currentHref: "/dashboard/videos/projects/p1" });
  });

  it("keeps admins going to the editor, as proxy.ts lets them in", async () => {
    m.session.user.hasActiveSubscription = false;
    m.session.user.adminRole = "ADMIN";
    await expect(render("v2", "v2")).rejects.toThrow("REDIRECT /dashboard/videos/projects/p1");
  });
});
