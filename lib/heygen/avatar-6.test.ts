import { afterEach, describe, expect, it, vi } from "vitest";

// Avatar 6 (Pro and Ultra since 2026-12-05). The request shapes were checked
// against HeyGen on 2026-12-05: real 1080p renders of both engines, and fake
// avatar ids for the resolution rules (720p and 4K are rejected; a studio
// video takes 1080p only).
import { createHeyGenStudioVideo, createHeyGenVideo, heygenEngineType, isAvatar6 } from "@/lib/heygen";
import { ENGINE_CREDITS_PER_SECOND_MILLI } from "@/lib/heygen/credits";
import { ENGINE_LABEL } from "@/lib/video-display";
import { generateVideoSchema, resolutionAllowed } from "@/lib/validations/video";

function captureBody() {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { video_id: "v1" } }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("HEYGEN_API_KEY", "test-key");
  return () => JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const single = { avatarId: "look1", script: "Hi.", voiceId: "v" };
const scene = { kind: "avatar" as const, avatarId: "look1", script: "Hi.", voiceId: "v" };

describe("Avatar 6 requests", () => {
  it("sends HeyGen's engine names", async () => {
    expect(heygenEngineType("avatar_6")).toBe("heygen-avatar-6");
    expect(heygenEngineType("avatar_6_turbo")).toBe("heygen-avatar-6-turbo");
    expect(heygenEngineType("avatar_iii")).toBe("avatar_iii");
    expect(isAvatar6("avatar_6_turbo")).toBe(true);
    expect(isAvatar6("avatar_v")).toBe(false);

    const body = captureBody();
    await createHeyGenVideo({ ...single, engine: "avatar_6_turbo" });
    expect(body().engine).toEqual({ type: "heygen-avatar-6-turbo" });
  });

  it("renders a single video at 1080p (or 2K), never 720p or 4K", async () => {
    for (const [asked, sent] of [[undefined, "1080p"], ["720p", "1080p"], ["4k", "1080p"], ["1080p", "1080p"], ["2k", "2k"]] as const) {
      const body = captureBody();
      await createHeyGenVideo({ ...single, engine: "avatar_6", resolution: asked });
      expect(body().resolution).toBe(sent);
      vi.unstubAllGlobals();
    }
  });

  it("renders a project at 1080p, with the engine on each avatar scene", async () => {
    const body = captureBody();
    await createHeyGenStudioVideo({ engine: "avatar_6", resolution: "720p", scenes: [scene] });
    const sent = body();
    expect(sent.resolution).toBe("1080p");
    expect(sent.scenes[0].input.engine).toEqual({ type: "heygen-avatar-6" });
  });

  it("leaves the older engines' requests unchanged", async () => {
    const body = captureBody();
    await createHeyGenVideo({ ...single, engine: "avatar_v" });
    const sent = body();
    expect(sent.engine).toEqual({ type: "avatar_v" });
    expect("resolution" in sent).toBe(false);
  });
});

describe("Avatar 6 in the app", () => {
  it("shows Standard / Pro / Ultra, with Avatar IV and V as the Classic tiers", () => {
    expect(ENGINE_LABEL).toEqual({
      AVATAR_III: "Standard",
      AVATAR_6_TURBO: "Pro",
      AVATAR_6: "Ultra",
      AVATAR_IV: "Classic Pro",
      AVATAR_V: "Classic Ultra",
    });
  });

  it("keeps each tier's credit price: Pro and Ultra cost what they did before", () => {
    expect(ENGINE_CREDITS_PER_SECOND_MILLI.AVATAR_6_TURBO).toBe(ENGINE_CREDITS_PER_SECOND_MILLI.AVATAR_IV);
    expect(ENGINE_CREDITS_PER_SECOND_MILLI.AVATAR_6).toBe(ENGINE_CREDITS_PER_SECOND_MILLI.AVATAR_V);
  });

  it("allows only the default resolution or 1080p with Avatar 6", () => {
    expect(resolutionAllowed("avatar_6", "1080p")).toBe(true);
    expect(resolutionAllowed("avatar_6", "720p")).toBe(false);
    expect(resolutionAllowed("avatar_6_turbo", "4k")).toBe(false);
    expect(resolutionAllowed("avatar_iii", "4k")).toBe(true);
    expect(resolutionAllowed("avatar_v", "720p")).toBe(true);

    expect(generateVideoSchema.safeParse({ script: "Hi", engine: "avatar_6" }).success).toBe(true);
    expect(generateVideoSchema.safeParse({ script: "Hi", engine: "avatar_6_turbo", resolution: "1080p" }).success).toBe(true);
    expect(generateVideoSchema.safeParse({ script: "Hi", engine: "avatar_6", resolution: "720p" }).success).toBe(false);
  });
});
