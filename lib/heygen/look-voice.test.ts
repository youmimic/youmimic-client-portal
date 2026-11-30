import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ avatarLook: { findFirst: vi.fn() } }));
const heygen = vi.hoisted(() => ({ getHeyGenAvatarLook: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/heygen", () => heygen);

import { defaultVoiceForLook, siblingLookVoice } from "@/lib/heygen/look-voice";

beforeEach(() => {
  vi.clearAllMocks();
  db.avatarLook.findFirst.mockResolvedValue(null);
});

describe("defaultVoiceForLook", () => {
  it("uses the look's own default voice when the provider has one", async () => {
    heygen.getHeyGenAvatarLook.mockResolvedValue({ default_voice_id: "own" });
    expect(await defaultVoiceForLook("hg-1")).toBe("own");
    expect(db.avatarLook.findFirst).not.toHaveBeenCalled();
  });

  it("borrows the voice of another look of the same avatar when the look has none", async () => {
    heygen.getHeyGenAvatarLook.mockResolvedValue({ default_voice_id: null });
    db.avatarLook.findFirst.mockResolvedValue({ defaultVoiceId: "sibling" });
    expect(await defaultVoiceForLook("hg-photo")).toBe("sibling");
    expect(db.avatarLook.findFirst.mock.calls[0][0].where).toEqual({
      avatar: { looks: { some: { heygenLookId: "hg-photo" } } },
      heygenLookId: { not: "hg-photo" },
      defaultVoiceId: { not: null },
    });
  });

  it("returns null when no look of the avatar has a voice", async () => {
    heygen.getHeyGenAvatarLook.mockResolvedValue({ default_voice_id: null });
    expect(await defaultVoiceForLook("hg-photo")).toBeNull();
  });

  it("passes provider errors on instead of guessing a voice", async () => {
    heygen.getHeyGenAvatarLook.mockRejectedValue(new Error("provider down"));
    await expect(defaultVoiceForLook("hg-1")).rejects.toThrow("provider down");
    expect(await siblingLookVoice("hg-1")).toBeNull();
  });
});
