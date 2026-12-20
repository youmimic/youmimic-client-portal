import { beforeEach, describe, expect, it, vi } from "vitest";

// In-memory stand-in for the two tables the limits are counted from.
type Look = { id: string; avatarId: string; source: "FILMED" | "AI"; status: string; heygenLookId: string };
type Gen = { id: string; avatarId: string; heygenLookId: string; refunded: boolean; createdAt: Date };
const store = vi.hoisted(() => ({ looks: [] as Look[], gens: [] as Gen[], n: 0 }));

const PERIOD = { start: new Date("2026-12-10T00:00:00Z"), end: new Date("2027-01-10T00:00:00Z") };

const db = vi.hoisted(() => {
  const matchGen = (g: Gen, where: Record<string, unknown>) => {
    if (where.avatarId && g.avatarId !== where.avatarId) return false;
    if (where.refunded === false && g.refunded) return false;
    const id = where.heygenLookId as { startsWith?: string } | string | undefined;
    if (typeof id === "string" && g.heygenLookId !== id) return false;
    if (id && typeof id === "object" && id.startsWith && !g.heygenLookId.startsWith(id.startsWith)) return false;
    const c = where.createdAt as { gte?: Date; lt?: Date; gt?: Date } | undefined;
    if (c?.gte && g.createdAt < c.gte) return false;
    if (c?.lt && g.createdAt >= c.lt) return false;
    if (c?.gt && g.createdAt <= c.gt) return false;
    return true;
  };
  const client = {
    user: { findUnique: vi.fn() },
    avatar: { findFirst: vi.fn() },
    avatarLook: {
      count: vi.fn(async ({ where }: { where: { avatarId: string } }) =>
        store.looks.filter((l) => l.avatarId === where.avatarId && l.source === "AI" && l.status !== "failed").length,
      ),
      create: vi.fn(async ({ data }: { data: Omit<Look, "id"> }) => {
        const look = { id: `lk${++store.n}`, ...data };
        store.looks.push(look);
        return { id: look.id };
      }),
      findFirst: vi.fn(),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        store.looks = store.looks.filter((l) => l.id !== where.id);
      }),
      updateMany: vi.fn(),
    },
    aiLookGeneration: {
      count: vi.fn(async ({ where }: { where: Record<string, unknown> }) => store.gens.filter((g) => matchGen(g, where)).length),
      findUnique: vi.fn(async ({ where }: { where: { heygenLookId: string } }) => store.gens.find((g) => g.heygenLookId === where.heygenLookId) ?? null),
      create: vi.fn(async ({ data }: { data: { avatarId: string; heygenLookId: string } }) => {
        const gen = { id: `g${++store.n}`, avatarId: data.avatarId, heygenLookId: data.heygenLookId, refunded: false, createdAt: new Date() };
        store.gens.push(gen);
        return { id: gen.id };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { heygenLookId: string } }) => {
        const gen = store.gens.find((g) => g.id === where.id)!;
        gen.heygenLookId = data.heygenLookId;
      }),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        store.gens = store.gens.filter((g) => g.id !== where.id);
      }),
      updateMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        for (const g of store.gens.filter((x) => matchGen(x, where))) g.refunded = true;
      }),
    },
    videoScene: { updateMany: vi.fn() },
    $executeRaw: vi.fn(),
    $transaction: vi.fn(),
  };
  client.$transaction.mockImplementation(async (arg: unknown) =>
    typeof arg === "function" ? (arg as (tx: typeof client) => unknown)(client) : Promise.all(arg as Promise<unknown>[]),
  );
  return client;
});

const ledger = vi.hoisted(() => ({ resolveBillingPeriod: vi.fn() }));
const settings = vi.hoisted(() => ({ getSetting: vi.fn() }));
const rate = vi.hoisted(() => ({ checkRateLimit: vi.fn() }));
const check = vi.hoisted(() => ({ checkLookPrompt: vi.fn() }));
const heygen = vi.hoisted(() => ({ createHeyGenPromptLook: vi.fn(), deleteHeyGenLook: vi.fn() }));
const photos = vi.hoisted(() => ({ storeReferenceImages: vi.fn(), removeReferenceImages: vi.fn() }));
vi.mock("@/lib/looks/reference-images", () => photos);

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/usage/ledger", () => ledger);
vi.mock("@/lib/settings", () => settings);
vi.mock("@/lib/rate-limit", () => rate);
vi.mock("@/lib/ai/check-look-prompt", () => ({ ...check, LOOK_CHECK_UNAVAILABLE: "We couldn't check your description just now." }));
vi.mock("@/lib/heygen", async () => {
  class HeyGenApiError extends Error {
    constructor(message: string, public code?: string, public status?: number) {
      super(message);
    }
  }
  return { ...heygen, HeyGenApiError };
});

import { HeyGenApiError } from "@/lib/heygen";
import { aiLookUsageFor, createAiLook, deleteAiLook, recordAiLookFailure } from "@/lib/looks/ai-looks";

const input = (over: Partial<Parameters<typeof createAiLook>[2]> = {}) => ({
  requestId: `00000000-0000-4000-8000-${String(++store.n).padStart(12, "0")}`,
  presetKey: "christmas-2026",
  prompt: "A red knit jumper in a festive living room",
  referenceLookId: "film1",
  aspectRatio: "16:9" as const,
  ...over,
});

function plan(planType: string | null) {
  ledger.resolveBillingPeriod.mockResolvedValue({
    subscriptionId: planType ? "sub1" : null,
    planType: planType ?? "FREE",
    periodStart: PERIOD.start,
    periodEnd: PERIOD.end,
  });
}

function addAiLook(status = "ready") {
  const id = `ai${++store.n}`;
  store.looks.push({ id, avatarId: "av1", source: "AI", status, heygenLookId: `hg-${id}` });
  store.gens.push({ id: `g-${id}`, avatarId: "av1", heygenLookId: `hg-${id}`, refunded: false, createdAt: new Date("2026-12-15T00:00:00Z") });
  return id;
}

beforeEach(() => {
  vi.clearAllMocks();
  store.looks = [{ id: "film1", avatarId: "av1", source: "FILMED", status: "ready", heygenLookId: "hg-film1" }];
  store.gens = [];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  settings.getSetting.mockResolvedValue(true);
  db.user.findUnique.mockResolvedValue({ adminRole: null });
  db.avatar.findFirst.mockImplementation(async () => ({ id: "av1", name: "Neil", looks: store.looks.filter((l) => l.avatarId === "av1") }));
  plan("SMALL_BUSINESS");
  rate.checkRateLimit.mockResolvedValue({ allowed: true });
  check.checkLookPrompt.mockResolvedValue({ ok: true });
  heygen.createHeyGenPromptLook.mockImplementation(async () => ({ lookId: `hg-new${++store.n}` }));
  photos.storeReferenceImages.mockImplementation(async (_u: string, imgs: Buffer[]) => imgs.map((_, i) => `https://blob/p${i}.jpg`));
});

describe("createAiLook", () => {
  it("makes a look from a filmed look, records it against the month, and names it after the style", async () => {
    const { lookId } = await createAiLook("u1", "av1", input());
    const look = store.looks.find((l) => l.id === lookId)!;
    expect(look).toMatchObject({ source: "AI", status: "processing", name: "Classic Christmas", presetKey: "christmas-2026", createdByUserId: "u1" });
    expect(store.gens).toHaveLength(1);
    expect(store.gens[0].heygenLookId).toBe(look.heygenLookId);
    expect(heygen.createHeyGenPromptLook).toHaveBeenCalledWith(
      expect.objectContaining({ referenceLookId: "hg-film1", aspectRatio: "16:9", name: "Neil - Classic Christmas (AI)" }),
    );
  });

  it("refuses once the kept limit is reached (Small Business keeps 2), without calling the provider", async () => {
    addAiLook();
    addAiLook("processing");
    await expect(createAiLook("u1", "av1", input())).rejects.toMatchObject({ code: "KEPT_LIMIT", status: 422 });
    expect(check.checkLookPrompt).not.toHaveBeenCalled();
    expect(heygen.createHeyGenPromptLook).not.toHaveBeenCalled();
  });

  it("doesn't count failed looks as kept", async () => {
    addAiLook("failed");
    addAiLook("failed");
    await expect(createAiLook("u1", "av1", input())).resolves.toHaveProperty("lookId");
  });

  it("counts deleted looks against the month, so the 5th in a month on Small Business is refused", async () => {
    for (let i = 0; i < 4; i++) {
      const id = addAiLook();
      store.looks = store.looks.filter((l) => l.id !== id); // deleted, its month row stays
    }
    await expect(createAiLook("u1", "av1", input())).rejects.toMatchObject({ code: "MONTHLY_LIMIT" });
  });

  it("doesn't count refunded (failed) looks against the month, or looks from an earlier period", async () => {
    for (let i = 0; i < 3; i++) addAiLook("failed");
    store.gens.forEach((g) => (g.refunded = true));
    store.gens.push({ id: "old", avatarId: "av1", heygenLookId: "hg-old", refunded: false, createdAt: new Date("2026-11-20T00:00:00Z") });
    await expect(createAiLook("u1", "av1", input())).resolves.toHaveProperty("lookId");
  });

  it("uses the plan's limits: Mid Market keeps 5", async () => {
    plan("MID_MARKET");
    for (let i = 0; i < 4; i++) addAiLook();
    await expect(createAiLook("u1", "av1", input())).resolves.toHaveProperty("lookId");
    await expect(createAiLook("u1", "av1", input())).rejects.toMatchObject({ code: "KEPT_LIMIT" });
  });

  it("needs a subscription, except for admins, who get Small Business limits to test with", async () => {
    plan(null);
    await expect(createAiLook("u1", "av1", input())).rejects.toMatchObject({ code: "NO_SUBSCRIPTION", status: 403 });
    db.user.findUnique.mockResolvedValue({ adminRole: "SUPER_ADMIN" });
    await expect(createAiLook("admin", "av1", input())).resolves.toHaveProperty("lookId");
  });

  it("is off for clients until the launch switch is on", async () => {
    settings.getSetting.mockResolvedValue(false);
    await expect(createAiLook("u1", "av1", input())).rejects.toMatchObject({ code: "FEATURE_UNAVAILABLE", status: 403 });
  });

  it("only works on the client's own avatar, from a ready filmed look", async () => {
    db.avatar.findFirst.mockResolvedValueOnce(null);
    await expect(createAiLook("u2", "av1", input())).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    const ai = addAiLook();
    await expect(createAiLook("u1", "av1", input({ referenceLookId: ai }))).rejects.toMatchObject({ code: "BAD_REFERENCE" });
  });

  it("passes on a refused description and makes nothing", async () => {
    check.checkLookPrompt.mockResolvedValueOnce({ ok: false, kind: "refused", reason: "Logos can't be added." });
    await expect(createAiLook("u1", "av1", input())).rejects.toMatchObject({ code: "PROMPT_REFUSED", message: "Logos can't be added." });
    check.checkLookPrompt.mockResolvedValueOnce({ ok: false, kind: "unavailable" });
    await expect(createAiLook("u1", "av1", input())).rejects.toMatchObject({ code: "CHECK_UNAVAILABLE", status: 503 });
    expect(heygen.createHeyGenPromptLook).not.toHaveBeenCalled();
    expect(store.gens).toHaveLength(0);
  });

  it("gives the reservation back when the provider refuses, and explains running out of credit", async () => {
    heygen.createHeyGenPromptLook.mockRejectedValueOnce(new HeyGenApiError("no credit", "insufficient_credit", 402));
    await expect(createAiLook("u1", "av1", input())).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", status: 503 });
    expect(store.gens).toHaveLength(0);
    expect(store.looks.filter((l) => l.source === "AI")).toHaveLength(0);
  });

  it("sends the client's photos with the look and keeps them on it, once they've confirmed they own them", async () => {
    const imgs = [Buffer.from("a"), Buffer.from("b")];
    await expect(createAiLook("u1", "av1", input({ referenceImages: imgs }))).rejects.toMatchObject({
      code: "RIGHTS_NOT_CONFIRMED",
      status: 422,
    });
    expect(photos.storeReferenceImages).not.toHaveBeenCalled();

    const { lookId } = await createAiLook("u1", "av1", input({ referenceImages: imgs, rightsConfirmed: true }));
    expect(photos.storeReferenceImages).toHaveBeenCalledWith("u1", imgs);
    expect(heygen.createHeyGenPromptLook).toHaveBeenCalledWith(
      expect.objectContaining({ referenceImageUrls: ["https://blob/p0.jpg", "https://blob/p1.jpg"] }),
    );
    const look = store.looks.find((l) => l.id === lookId) as unknown as { referenceImageUrls: string[]; referenceRightsConfirmedAt: Date };
    expect(look.referenceImageUrls).toEqual(["https://blob/p0.jpg", "https://blob/p1.jpg"]);
    expect(look.referenceRightsConfirmedAt).toBeInstanceOf(Date);
  });

  it("stores no photos and records no confirmation for a look without photos", async () => {
    const { lookId } = await createAiLook("u1", "av1", input());
    expect(photos.storeReferenceImages).not.toHaveBeenCalled();
    expect(heygen.createHeyGenPromptLook).toHaveBeenCalledWith(expect.objectContaining({ referenceImageUrls: [] }));
    expect(store.looks.find((l) => l.id === lookId)).toMatchObject({ referenceImageUrls: [], referenceRightsConfirmedAt: null });
  });

  it("deletes the photos and the reservation when the provider refuses the look", async () => {
    heygen.createHeyGenPromptLook.mockRejectedValueOnce(new HeyGenApiError("bad", "moderation_failed", 400));
    await expect(
      createAiLook("u1", "av1", input({ referenceImages: [Buffer.from("a")], rightsConfirmed: true })),
    ).rejects.toMatchObject({ code: "PROMPT_REFUSED" });
    expect(photos.removeReferenceImages).toHaveBeenCalledWith(["https://blob/p0.jpg"]);
    expect(store.gens).toHaveLength(0);
  });

  it("gives the reservation back if the photos can't be saved, without calling the provider", async () => {
    photos.storeReferenceImages.mockRejectedValueOnce(new Error("store down"));
    await expect(
      createAiLook("u1", "av1", input({ referenceImages: [Buffer.from("a")], rightsConfirmed: true })),
    ).rejects.toMatchObject({ code: "PROVIDER_ERROR", status: 502 });
    expect(heygen.createHeyGenPromptLook).not.toHaveBeenCalled();
    expect(store.gens).toHaveLength(0);
  });

  it("is rate limited", async () => {
    rate.checkRateLimit.mockResolvedValueOnce({ allowed: false });
    await expect(createAiLook("u1", "av1", input())).rejects.toMatchObject({ code: "RATE_LIMIT", status: 429 });
  });
});

describe("deleteAiLook", () => {
  it("deletes an AI look, clears scenes that used it and removes it from the provider, keeping the month count", async () => {
    const id = addAiLook();
    db.avatarLook.findFirst.mockResolvedValueOnce({ id, source: "AI", heygenLookId: `hg-${id}`, referenceImageUrls: ["https://blob/p0.jpg"] });
    await deleteAiLook("u1", "av1", id);
    expect(photos.removeReferenceImages).toHaveBeenCalledWith(["https://blob/p0.jpg"]);
    expect(db.videoScene.updateMany).toHaveBeenCalledWith({ where: { avatarLookId: id }, data: { avatarLookId: null } });
    expect(store.looks.find((l) => l.id === id)).toBeUndefined();
    expect(heygen.deleteHeyGenLook).toHaveBeenCalledWith(`hg-${id}`);
    expect(store.gens).toHaveLength(1);
  });

  it("refuses filmed looks and looks that aren't the client's", async () => {
    db.avatarLook.findFirst.mockResolvedValueOnce({ id: "film1", source: "FILMED", heygenLookId: "hg-film1" });
    await expect(deleteAiLook("u1", "av1", "film1")).rejects.toMatchObject({ code: "NOT_AI_LOOK" });
    db.avatarLook.findFirst.mockResolvedValueOnce(null);
    await expect(deleteAiLook("u2", "av1", "x")).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
    expect(db.avatarLook.delete).not.toHaveBeenCalled();
  });
});

describe("usage and failures", () => {
  it("reports kept and monthly counts per avatar", async () => {
    addAiLook();
    const id = addAiLook();
    store.looks = store.looks.filter((l) => l.id !== id);
    const usage = await aiLookUsageFor("u1", ["av1"]);
    expect(usage.av1).toMatchObject({ limits: { kept: 2, perMonth: 4 }, kept: 1, madeThisPeriod: 2, resetsAt: PERIOD.end.toISOString() });
  });

  it("marks a failed look as refunded", async () => {
    addAiLook("failed");
    await recordAiLookFailure(store.gens[0].heygenLookId, "training_failed");
    expect(store.gens[0].refunded).toBe(true);
  });
});
