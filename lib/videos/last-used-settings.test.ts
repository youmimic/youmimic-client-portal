import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ default: {} }));

import { lastUsedVideoSettings } from "@/lib/videos/last-used-settings";

function db(latest: { engine: string; resolution: string | null } | null) {
  const findFirst = vi.fn().mockResolvedValue(latest);
  return { db: { generatedVideo: { findFirst } } as never, findFirst };
}

describe("lastUsedVideoSettings", () => {
  it("returns null for someone who has never made a video", async () => {
    expect(await lastUsedVideoSettings("u1", db(null).db)).toBeNull();
  });

  it("uses the engine and resolution of the user's newest video", async () => {
    const { db: d, findFirst } = db({ engine: "AVATAR_IV", resolution: "1080p" });
    expect(await lastUsedVideoSettings("u1", d)).toEqual({ engine: "AVATAR_IV", resolution: "1080p" });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "u1" }, orderBy: { createdAt: "desc" } }),
    );
  });

  it("keeps 4K for Standard quality", async () => {
    expect(await lastUsedVideoSettings("u1", db({ engine: "AVATAR_III", resolution: "4k" }).db)).toEqual({
      engine: "AVATAR_III",
      resolution: "4k",
    });
  });

  it("drops a resolution the engine can't render", async () => {
    expect(await lastUsedVideoSettings("u1", db({ engine: "AVATAR_6", resolution: "720p" }).db)).toEqual({
      engine: "AVATAR_6",
      resolution: null,
    });
  });
});
