import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  videoProject: { findFirst: vi.fn(), updateMany: vi.fn() },
  avatar: { findMany: vi.fn() },
  avatarLook: { findFirst: vi.fn() },
  generatedVideo: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
  usageLedgerEntry: { update: vi.fn() },
  overlayClip: { createMany: vi.fn() },
  $transaction: vi.fn(async (ops: unknown[]) => Promise.all(ops)),
}));
const overlayWorker = vi.hoisted(() => ({ advanceOverlayVideo: vi.fn(async () => "waiting") }));
const overlayAccess = vi.hoisted(() => ({ avatarOverlayEnabledFor: vi.fn(async () => true) }));
const heygen = vi.hoisted(() => ({
  createHeyGenStudioVideo: vi.fn(),
  getHeyGenAvatarLook: vi.fn(),
}));
const ledger = vi.hoisted(() => ({
  reserveCreditsForGeneration: vi.fn(),
  releaseReservation: vi.fn(),
}));

// The launch switch (lib/backgrounds/access.ts) has its own tests; here backgrounds are allowed.
vi.mock("@/lib/backgrounds/access", async (orig) => ({ ...(await orig<typeof import("@/lib/backgrounds/access")>()), backgroundsEnabledFor: vi.fn(async () => true) }));
vi.mock("@/lib/prisma", () => ({ default: prismaMock }));
vi.mock("@/lib/heygen", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/heygen")>();
  return { ...actual, ...heygen };
});
vi.mock("@/lib/usage/ledger", () => ledger);
vi.mock("@/lib/projects/overlay/render", () => overlayWorker);
vi.mock("@/lib/projects/overlay/access", () => overlayAccess);
vi.mock("@/lib/slides/images", async (orig) => ({
  ...(await orig<typeof import("@/lib/slides/images")>()),
  slideRenditionUrl: vi.fn(async (_u: string, id: string) => `https://blob.example/renditions/${id}.png`),
}));

import { HeyGenApiError } from "@/lib/heygen";
import { generateProject } from "@/lib/projects/generate";
import { ProjectError } from "@/lib/projects/service";

const avatarRow = {
  id: "a1",
  name: "Neil",
  status: "ready",
  heygenAvatarId: "h-avatar",
  looks: [{ id: "l1", name: "Suit", status: "ready", previewUrl: null, videoUrl: null, heygenLookId: "hl-1" }],
};

function project(over: Record<string, unknown> = {}) {
  return {
    id: "p1",
    userId: "u1",
    title: "Launch video",
    status: "DRAFT",
    aspectRatio: "16:9",
    resolution: null,
    engine: "AVATAR_III",
    defaultAvatarId: "a1",
    defaultAvatarLookId: "l1",
    defaultVoiceId: null,
    defaultVoiceName: null,
    version: 3,
    captionsEnabled: false,
    scenes: [
      { id: "s1", orderIndex: 0, title: "Intro", script: "Welcome to the launch", kind: "AVATAR", avatarId: null, avatarLookId: null, voiceId: null, voiceName: null, backgroundColor: null, mediaUrl: null, mediaDurationSeconds: null, motionPrompt: null },
      { id: "s2", orderIndex: 1, title: "", script: "Here is what is new", kind: "AVATAR", avatarId: null, avatarLookId: null, voiceId: "v-own", voiceName: "Liam", backgroundColor: "#112233", mediaUrl: null, mediaDurationSeconds: null, motionPrompt: null },
    ],
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.videoProject.findFirst.mockResolvedValue(project());
  prismaMock.videoProject.updateMany.mockResolvedValue({ count: 1 });
  prismaMock.avatar.findMany.mockResolvedValue([avatarRow]);
  prismaMock.avatarLook.findFirst.mockResolvedValue(null);
  prismaMock.generatedVideo.create.mockResolvedValue({ id: "gv1" });
  prismaMock.generatedVideo.update.mockResolvedValue({ id: "gv1" });
  heygen.getHeyGenAvatarLook.mockResolvedValue({ default_voice_id: "v-default" });
  heygen.createHeyGenStudioVideo.mockResolvedValue({ video_id: "provider-1" });
  ledger.reserveCreditsForGeneration.mockResolvedValue({ ok: true, ledgerEntryId: "led1" });
});

describe("generateProject", () => {
  it("sends every scene in order as one provider job and reserves credits once", async () => {
    const result = await generateProject("u1", "p1", 3);
    expect(result).toEqual({ ok: true, generatedVideoId: "gv1" });

    expect(heygen.createHeyGenStudioVideo).toHaveBeenCalledOnce();
    const call = heygen.createHeyGenStudioVideo.mock.calls[0][0];
    expect(call.scenes).toEqual([
      { kind: "avatar", avatarId: "hl-1", script: "Welcome to the launch", voiceId: "v-default", backgroundColor: null, motionPrompt: null, voiceLocale: null },
      { kind: "avatar", avatarId: "hl-1", script: "Here is what is new", voiceId: "v-own", backgroundColor: "#112233", motionPrompt: null, voiceLocale: null },
    ]);
    expect(call).toMatchObject({ engine: "avatar_iii", aspectRatio: "16:9", title: "Launch video" });

    expect(ledger.reserveCreditsForGeneration).toHaveBeenCalledOnce();
    expect(ledger.reserveCreditsForGeneration.mock.calls[0][0].script).toBe("Welcome to the launch\nHere is what is new");

    // Row is created PENDING, before the provider is ever called — see
    // lib/projects/generate.ts's own comment — then updated to PROCESSING
    // with the provider's id once it actually accepts the job.
    const created = prismaMock.generatedVideo.create.mock.calls[0][0].data;
    expect(created).toMatchObject({ projectId: "p1", status: "PENDING", avatarId: "a1" });
    expect(created.heygenVideoId).toBeUndefined();
    expect(created.sceneSnapshot).toHaveLength(2);
    expect(prismaMock.generatedVideo.update).toHaveBeenCalledWith({
      where: { id: "gv1" },
      data: { status: "PROCESSING", heygenVideoId: "provider-1" },
    });
    expect(prismaMock.usageLedgerEntry.update).toHaveBeenCalledWith({ where: { id: "led1" }, data: { videoId: "gv1" } });
  });

  it("claims the project with a conditional update, so a second click cannot start another render", async () => {
    await generateProject("u1", "p1", 3);
    expect(prismaMock.videoProject.updateMany.mock.calls[0][0].where).toEqual({
      id: "p1",
      userId: "u1",
      version: 3,
      status: { not: "GENERATING" },
    });
  });

  it("does nothing when the project is already generating", async () => {
    prismaMock.videoProject.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaMock.videoProject.findFirst.mockResolvedValueOnce(project()).mockResolvedValueOnce({ status: "GENERATING" });
    await expect(generateProject("u1", "p1", 3)).rejects.toMatchObject({ code: "GENERATING" });
    expect(ledger.reserveCreditsForGeneration).not.toHaveBeenCalled();
    expect(heygen.createHeyGenStudioVideo).not.toHaveBeenCalled();
  });

  it("reports a version conflict when the project changed elsewhere", async () => {
    prismaMock.videoProject.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaMock.videoProject.findFirst.mockResolvedValueOnce(project()).mockResolvedValueOnce({ status: "DRAFT" });
    await expect(generateProject("u1", "p1", 2)).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    expect(heygen.createHeyGenStudioVideo).not.toHaveBeenCalled();
  });

  it("refuses an incomplete project without claiming it or spending credits", async () => {
    prismaMock.videoProject.findFirst.mockResolvedValue(
      project({ scenes: [{ id: "s1", orderIndex: 0, title: "", script: "", avatarId: null, avatarLookId: null, voiceId: null, voiceName: null, backgroundColor: null }] }),
    );
    const result = await generateProject("u1", "p1", 3);
    expect(result).toMatchObject({ ok: false, code: "NOT_READY" });
    expect(prismaMock.videoProject.updateMany).not.toHaveBeenCalled();
    expect(ledger.reserveCreditsForGeneration).not.toHaveBeenCalled();
  });

  it("gives the project back its previous status when credits run out", async () => {
    ledger.reserveCreditsForGeneration.mockResolvedValue({
      ok: false,
      code: "OVER_LIMIT",
      creditsUsedMilli: 10,
      creditsLimitMilli: 10,
      periodEnd: new Date("2026-10-01T00:00:00Z"),
    });
    const result = await generateProject("u1", "p1", 3);
    expect(result).toMatchObject({ ok: false, code: "OVER_LIMIT", creditsLimitMilli: 10 });
    expect(heygen.createHeyGenStudioVideo).not.toHaveBeenCalled();
    expect(prismaMock.videoProject.updateMany.mock.calls.at(-1)?.[0].data).toEqual({ status: "DRAFT" });
  });

  it("releases the reservation and records a failed render when the provider rejects the job", async () => {
    heygen.createHeyGenStudioVideo.mockRejectedValue(new HeyGenApiError("Avatar not found", "invalid_parameter", 400));
    const result = await generateProject("u1", "p1", 3);
    // People get a plain message; the provider's own text is kept on the
    // video row for admins (asserted below).
    expect(result).toMatchObject({ ok: false, code: "HEYGEN_ERROR", error: expect.stringMatching(/^We couldn't make this video/) });
    expect(ledger.releaseReservation).toHaveBeenCalledWith("led1");
    // The PENDING row created before the (now-rejected) provider call gets
    // updated to FAILED, rather than a second row being created.
    expect(prismaMock.generatedVideo.create.mock.calls[0][0].data).toMatchObject({ status: "PENDING", projectId: "p1" });
    expect(prismaMock.generatedVideo.update).toHaveBeenCalledWith({
      where: { id: "gv1" },
      data: { status: "FAILED", errorMessage: "Avatar not found" },
    });
    expect(prismaMock.videoProject.updateMany.mock.calls.at(-1)?.[0].data).toEqual({ status: "FAILED" });
  });

  it("fails clearly, and undoes the claim, when a scene has no voice", async () => {
    heygen.getHeyGenAvatarLook.mockResolvedValue({ default_voice_id: null });
    const result = await generateProject("u1", "p1", 3);
    expect(result).toMatchObject({ ok: false, code: "NO_VOICE" });
    expect(result.ok === false && result.error).toContain("Scene 1");
    expect(ledger.reserveCreditsForGeneration).not.toHaveBeenCalled();
  });

  it("borrows a voice from another look of the same avatar when the look has none", async () => {
    heygen.getHeyGenAvatarLook.mockResolvedValue({ default_voice_id: null });
    prismaMock.avatarLook.findFirst.mockResolvedValue({ defaultVoiceId: "v-sibling" });
    const result = await generateProject("u1", "p1", 3);
    expect(result).toMatchObject({ ok: true });
    const scenes = heygen.createHeyGenStudioVideo.mock.calls[0][0].scenes;
    expect(scenes[0]).toMatchObject({ voiceId: "v-sibling" });
    expect(scenes[1]).toMatchObject({ voiceId: "v-own" });
  });

  it("cannot generate a project the user does not own", async () => {
    prismaMock.videoProject.findFirst.mockResolvedValue(null);
    await expect(generateProject("intruder", "p1", 3)).rejects.toBeInstanceOf(ProjectError);
    expect(prismaMock.videoProject.findFirst.mock.calls[0][0].where).toMatchObject({ id: "p1", userId: "intruder" });
  });

  it("resolves a scene's avatar at render time even when the user doesn't own it, as long as it's public", async () => {
    // The avatarRows lookup (the only avatar.findMany call filtered by a
    // specific id list) must accept a public avatar regardless of owner.
    await generateProject("u1", "p1", 3);
    const avatarRowsCall = prismaMock.avatar.findMany.mock.calls.find((call) => call[0]?.where?.id);
    expect(avatarRowsCall?.[0].where).toMatchObject({ OR: [{ userId: "u1" }, { isPublic: true }] });
  });

  it("requests the en-AU locale for scenes using a public avatar, but not an owned one", async () => {
    prismaMock.avatar.findMany.mockResolvedValue([{ ...avatarRow, isPublic: true }]);
    await generateProject("u1", "p1", 3);
    const call = heygen.createHeyGenStudioVideo.mock.calls[0][0];
    expect(call.scenes.every((s: { voiceLocale?: string | null }) => s.voiceLocale === "en-AU")).toBe(true);
  });

  it("refuses a project made only of image/video scenes, since a render must link to an avatar", async () => {
    prismaMock.videoProject.findFirst.mockResolvedValue(
      project({
        scenes: [
          { id: "s1", orderIndex: 0, title: "", script: "", kind: "IMAGE", avatarId: null, avatarLookId: null, voiceId: null, voiceName: null, backgroundColor: null, mediaUrl: "https://example.com/a.png", mediaDurationSeconds: 5, motionPrompt: null },
        ],
      }),
    );
    const result = await generateProject("u1", "p1", 3);
    expect(result).toMatchObject({ ok: false, code: "NOT_READY" });
    expect(result.ok === false && "error" in result && result.error).toMatch(/at least one Avatar or Slide \+ narration scene/i);
    expect(heygen.createHeyGenStudioVideo).not.toHaveBeenCalled();
  });

  it("sends captions, motion prompt and image/video scenes through to the provider", async () => {
    prismaMock.videoProject.findFirst.mockResolvedValue(
      project({
        engine: "AVATAR_V",
        captionsEnabled: true,
        scenes: [
          { id: "s1", orderIndex: 0, title: "Intro", script: "Welcome", kind: "AVATAR", avatarId: null, avatarLookId: null, voiceId: null, voiceName: null, backgroundColor: null, mediaUrl: null, mediaDurationSeconds: null, motionPrompt: "smiles warmly" },
          { id: "s2", orderIndex: 1, title: "Logo", script: "", kind: "IMAGE", avatarId: null, avatarLookId: null, voiceId: null, voiceName: null, backgroundColor: null, mediaUrl: "https://example.com/logo.png", mediaDurationSeconds: 4, motionPrompt: null },
          { id: "s3", orderIndex: 2, title: "Clip", script: "Here's a look at the product", kind: "VIDEO", avatarId: null, avatarLookId: null, voiceId: "v-own", voiceName: "Liam", backgroundColor: null, mediaUrl: "https://example.com/clip.mp4", mediaDurationSeconds: null, motionPrompt: null },
        ],
      }),
    );

    const result = await generateProject("u1", "p1", 3);
    expect(result).toMatchObject({ ok: true });

    const call = heygen.createHeyGenStudioVideo.mock.calls[0][0];
    expect(call.captions).toBe(true);
    expect(call.engine).toBe("avatar_v");
    expect(call.scenes).toEqual([
      { kind: "avatar", avatarId: "hl-1", script: "Welcome", voiceId: "v-default", backgroundColor: null, motionPrompt: "smiles warmly", voiceLocale: null },
      { kind: "image", mediaUrl: "https://example.com/logo.png", script: undefined, voiceId: undefined, durationSeconds: 4 },
      { kind: "video", mediaUrl: "https://example.com/clip.mp4", script: "Here's a look at the product", voiceId: "v-own" },
    ]);

    const created = prismaMock.generatedVideo.create.mock.calls[0][0].data;
    expect(created.sceneSnapshot).toEqual([
      { order: 1, kind: "AVATAR", title: "Intro", script: "Welcome", avatarName: "Neil", voiceName: null, backgroundColor: null, mediaUrl: null },
      { order: 2, kind: "IMAGE", title: "Logo", script: "", avatarName: null, voiceName: null, backgroundColor: null, mediaUrl: "https://example.com/logo.png" },
      { order: 3, kind: "VIDEO", title: "Clip", script: "Here's a look at the product", avatarName: null, voiceName: "Liam", backgroundColor: null, mediaUrl: "https://example.com/clip.mp4" },
    ]);
  });

  it("does not send motion_prompt on an engine other than Avatar V", async () => {
    prismaMock.videoProject.findFirst.mockResolvedValue(
      project({
        scenes: [
          { id: "s1", orderIndex: 0, title: "", script: "Hello", kind: "AVATAR", avatarId: null, avatarLookId: null, voiceId: null, voiceName: null, backgroundColor: null, mediaUrl: null, mediaDurationSeconds: null, motionPrompt: "smiles warmly" },
        ],
      }),
    );
    await generateProject("u1", "p1", 3);
    const call = heygen.createHeyGenStudioVideo.mock.calls[0][0];
    expect(call.scenes[0].motionPrompt).toBeNull();
  });

  it("rejects a narrated image scene with no resolvable voice, without spending credits", async () => {
    prismaMock.videoProject.findFirst.mockResolvedValue(
      project({
        defaultVoiceId: null,
        scenes: [
          { id: "s1", orderIndex: 0, title: "", script: "Hello", kind: "AVATAR", avatarId: null, avatarLookId: null, voiceId: "v-own", voiceName: "Liam", backgroundColor: null, mediaUrl: null, mediaDurationSeconds: null, motionPrompt: null },
          { id: "s2", orderIndex: 1, title: "", script: "Narrated image", kind: "IMAGE", avatarId: null, avatarLookId: null, voiceId: null, voiceName: null, backgroundColor: null, mediaUrl: "https://example.com/a.png", mediaDurationSeconds: null, motionPrompt: null },
        ],
      }),
    );
    const result = await generateProject("u1", "p1", 3);
    expect(result).toMatchObject({ ok: false, code: "NOT_READY" });
    expect(ledger.reserveCreditsForGeneration).not.toHaveBeenCalled();
  });
});

describe("generateProject: avatar on slides", () => {
  const slideScene = { id: "s0", orderIndex: 0, title: "Agenda", script: "Here is the plan", kind: "SLIDE", avatarId: null, avatarLookId: null, voiceId: null, voiceName: null, backgroundColor: null, mediaUrl: null, mediaDurationSeconds: null, motionPrompt: null, slideImageId: "img1", slideImage: { id: "img1", url: "https://blob.example/s.png", width: 1600, height: 900 }, avatarDisplay: "BUBBLE", avatarPosition: null, avatarSize: null };
  const silentImage = { id: "s3", orderIndex: 3, title: "", script: "", kind: "IMAGE", avatarId: null, avatarLookId: null, voiceId: null, voiceName: null, backgroundColor: null, mediaUrl: "https://example.com/pic.png", mediaDurationSeconds: 4, motionPrompt: null };
  const overlayProject = () => {
    const base = project();
    return { ...base, avatarOverlay: true, avatarOverlayPosition: "TOP_LEFT", avatarOverlaySize: "LARGE", watermarkUrl: null, watermarkPosition: "BOTTOM_RIGHT", scenes: [slideScene, ...base.scenes, silentImage] };
  };

  it("queues one clip per slide and avatar scene, saves the layout, and starts the first clips", async () => {
    prismaMock.videoProject.findFirst.mockResolvedValue(overlayProject());

    expect(await generateProject("u1", "p1", 3)).toEqual({ ok: true, generatedVideoId: "gv1" });
    expect(heygen.createHeyGenStudioVideo).not.toHaveBeenCalled();
    const clips = prismaMock.overlayClip.createMany.mock.calls[0][0].data;
    expect(clips.map((c: { order: number }) => c.order)).toEqual([1, 2, 3]);
    // The slide's clip is the avatar speaking the slide's narration, in its own voice.
    expect(clips[0].request).toMatchObject({
      engine: "avatar_iii",
      aspectRatio: "16:9",
      title: "Launch video, scene 1",
      scene: { kind: "avatar", avatarId: "hl-1", script: "Here is the plan", voiceId: "v-default" },
    });
    expect(clips[2].request.scene).toMatchObject({ kind: "avatar", voiceId: "v-own", backgroundColor: "#112233" });
    const videoUpdate = prismaMock.generatedVideo.update.mock.calls.find((c) => c[0].data.overlayLayout)![0].data;
    expect(videoUpdate).toMatchObject({ status: "PROCESSING" });
    expect(videoUpdate.overlayLayout).toEqual({
      aspectRatio: "16:9",
      watermark: null,
      scenes: [
        { order: 1, kind: "SLIDE", slideUrl: "https://blob.example/renditions/img1.png", display: "BUBBLE", position: "TOP_LEFT", size: "LARGE" },
        { order: 2, kind: "AVATAR" },
        { order: 3, kind: "AVATAR" },
        { order: 4, kind: "IMAGE", mediaUrl: "https://example.com/pic.png", durationSeconds: 4 },
      ],
    });
    expect(overlayWorker.advanceOverlayVideo).toHaveBeenCalledWith("gv1");
  });

  it("uses a slide's own placement over the project's", async () => {
    const own = { ...slideScene, avatarDisplay: "HIDDEN", avatarPosition: "CENTER", avatarSize: "SMALL" };
    prismaMock.videoProject.findFirst.mockResolvedValue({ ...overlayProject(), scenes: [own] });

    expect(await generateProject("u1", "p1", 3)).toEqual({ ok: true, generatedVideoId: "gv1" });
    const layout = prismaMock.generatedVideo.update.mock.calls.find((c) => c[0].data.overlayLayout)![0].data.overlayLayout;
    expect(layout.scenes[0]).toMatchObject({ display: "HIDDEN", position: "CENTER", size: "SMALL" });
    // A hidden slide still needs its clip: that's where the voice comes from.
    expect(prismaMock.overlayClip.createMany.mock.calls[0][0].data).toHaveLength(1);
  });

  it("renders the usual way while avatar on slides isn't available to the user", async () => {
    overlayAccess.avatarOverlayEnabledFor.mockResolvedValueOnce(false);
    prismaMock.videoProject.findFirst.mockResolvedValue(overlayProject());

    expect(await generateProject("u1", "p1", 3)).toEqual({ ok: true, generatedVideoId: "gv1" });
    expect(heygen.createHeyGenStudioVideo).toHaveBeenCalledTimes(1);
    expect(prismaMock.overlayClip.createMany).not.toHaveBeenCalled();
    expect(overlayWorker.advanceOverlayVideo).not.toHaveBeenCalled();
  });

  it("reports a clip the provider refused straight away", async () => {
    prismaMock.videoProject.findFirst.mockResolvedValue(overlayProject());
    overlayWorker.advanceOverlayVideo.mockResolvedValueOnce("failed");
    prismaMock.generatedVideo.findUnique.mockResolvedValue({ errorMessage: "Scene 1 couldn't be started: Voice not found" });

    expect(await generateProject("u1", "p1", 3)).toEqual({ ok: false, code: "HEYGEN_ERROR", error: "Scene 1 couldn't be started: Voice not found" });
    expect(prismaMock.videoProject.updateMany.mock.calls.at(-1)?.[0].data).toEqual({ status: "FAILED" });
  });

  it("refuses a narrated image scene before reserving anything", async () => {
    prismaMock.videoProject.findFirst.mockResolvedValue({ ...overlayProject(), scenes: [slideScene, { ...silentImage, script: "Narrated" }] });
    expect(await generateProject("u1", "p1", 3)).toMatchObject({ ok: false, code: "NOT_READY" });
    expect(ledger.reserveCreditsForGeneration).not.toHaveBeenCalled();
  });
});
