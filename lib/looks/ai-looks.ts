import prisma from "@/lib/prisma";
import { Prisma } from "@/app/generated/prisma/client";
import { ownAvatarWhere } from "@/lib/avatar-access";
import { getSetting } from "@/lib/settings";
import { resolveBillingPeriod } from "@/lib/usage/ledger";
import { checkRateLimit } from "@/lib/rate-limit";
import { aiLookLimitsFor, type AiLookLimits } from "@/lib/pricing/plans";
import { checkLookPrompt, LOOK_CHECK_UNAVAILABLE } from "@/lib/ai/check-look-prompt";
import { createHeyGenPromptLook, deleteHeyGenLook, HeyGenApiError } from "@/lib/heygen";
import { CUSTOM_LOOK_NAME, findPreset } from "@/lib/looks/presets";
import { removeReferenceImages, storeReferenceImages } from "@/lib/looks/reference-images";

// Client-made AI looks (owner's brief, 2026-12-20). A client picks a style,
// edits the description if they like, and the provider makes a new look of
// the same person from one of their filmed looks. Each look costs about
// US$1, so two limits apply per avatar, set by plan (aiLookLimitsFor):
// how many AI looks can exist at once, and how many can be made in a
// billing period. The monthly count lives in ai_look_generations, which
// keeps a row even after the look is deleted.
//
// Order of work in createAiLook: cheap checks, rate limit, a quick limit
// check, the safety check (an AI call), then a short locked transaction that
// re-checks both limits and reserves a row, then the provider call, then the
// look itself. The reservation (heygenLookId "pending:<requestId>") counts
// against both limits while the provider call runs, so two requests at once
// can't both take the last slot, without holding a transaction open across
// a slow external call.

export class LookError extends Error {
  constructor(
    public readonly code:
      | "FEATURE_UNAVAILABLE"
      | "NO_SUBSCRIPTION"
      | "NOT_FOUND"
      | "BAD_REFERENCE"
      | "KEPT_LIMIT"
      | "MONTHLY_LIMIT"
      | "RATE_LIMIT"
      | "PROMPT_REFUSED"
      | "CHECK_UNAVAILABLE"
      | "PROVIDER_UNAVAILABLE"
      | "PROVIDER_ERROR"
      | "NOT_AI_LOOK"
      | "RIGHTS_NOT_CONFIRMED",
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "LookError";
  }
}

const PENDING_PREFIX = "pending:";
const RATE_LIMIT = { limit: 5, windowMs: 60 * 60 * 1000 };

async function isAdmin(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { adminRole: true } });
  return !!user?.adminRole;
}

// Launch switch, same pattern as backgroundsEnabledFor: everyone once it's
// on, admins only until then.
export async function aiLooksEnabledFor(userId: string): Promise<boolean> {
  if (await getSetting("aiLooksForClients")) return true;
  return isAdmin(userId);
}

// The billing period and limits that apply to this user. Admins usually have
// no subscription of their own; they get Small Business limits so they can
// try the feature before it's switched on for clients.
async function accessFor(userId: string, db: Db = prisma) {
  const period = await resolveBillingPeriod(db, userId);
  if (period.subscriptionId) return { period, limits: aiLookLimitsFor(period.planType) };
  if (await isAdmin(userId)) return { period, limits: aiLookLimitsFor("SMALL_BUSINESS") };
  return { period, limits: { kept: 0, perMonth: 0 } };
}

export type AiLookUsage = {
  limits: AiLookLimits;
  kept: number;
  madeThisPeriod: number;
  // When the monthly count starts again (end of the billing period), ISO.
  resetsAt: string;
};

type Db = Prisma.TransactionClient;

// A reservation older than this was left by a request that never finished
// (the provider call is capped at 30 s), so it no longer holds a kept slot.
const STALE_RESERVATION_MS = 10 * 60 * 1000;

async function countKept(db: Db, avatarId: string): Promise<number> {
  const [looks, reserved] = await Promise.all([
    db.avatarLook.count({ where: { avatarId, source: "AI", status: { not: "failed" } } }),
    db.aiLookGeneration.count({
      where: {
        avatarId,
        heygenLookId: { startsWith: PENDING_PREFIX },
        createdAt: { gt: new Date(Date.now() - STALE_RESERVATION_MS) },
      },
    }),
  ]);
  return looks + reserved;
}

async function countMadeThisPeriod(db: Db, avatarId: string, start: Date, end: Date): Promise<number> {
  return db.aiLookGeneration.count({ where: { avatarId, refunded: false, createdAt: { gte: start, lt: end } } });
}

// Usage for each of a user's own avatars, for the avatars page.
export async function aiLookUsageFor(userId: string, avatarIds: string[]): Promise<Record<string, AiLookUsage>> {
  if (avatarIds.length === 0) return {};
  const { period, limits } = await accessFor(userId);
  const entries = await Promise.all(
    avatarIds.map(async (id) => {
      const [kept, made] = await Promise.all([
        countKept(prisma, id),
        countMadeThisPeriod(prisma, id, period.periodStart, period.periodEnd),
      ]);
      return [id, { limits, kept, madeThisPeriod: made, resetsAt: period.periodEnd.toISOString() }] as const;
    }),
  );
  return Object.fromEntries(entries);
}

export function formatResetDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "long", timeZone: "UTC" });
}

export type CreateAiLookInput = {
  requestId: string;
  presetKey: string | null;
  prompt: string;
  referenceLookId: string;
  aspectRatio: "16:9" | "9:16";
  // Photos already checked and shrunk by prepareReferenceImages.
  referenceImages?: Buffer[];
  rightsConfirmed?: boolean;
};

function limitErrors(limits: AiLookLimits, kept: number, made: number, resetsAt: Date): LookError | null {
  if (limits.kept === 0) {
    return new LookError("NO_SUBSCRIPTION", 403, "Your plan doesn't include new looks.");
  }
  if (kept >= limits.kept) {
    return new LookError(
      "KEPT_LIMIT",
      422,
      `You've used all ${limits.kept} AI-look slots for this avatar. Delete one to make room.`,
    );
  }
  if (made >= limits.perMonth) {
    return new LookError(
      "MONTHLY_LIMIT",
      422,
      `You've made all ${limits.perMonth} new looks for this avatar this month. You can make more from ${formatResetDate(resetsAt.toISOString())}.`,
    );
  }
  return null;
}

function providerError(err: unknown): LookError {
  if (err instanceof HeyGenApiError) {
    if (err.status === 402 || err.code === "insufficient_credit") {
      console.error("AI look: provider out of credit", err.message);
      return new LookError("PROVIDER_UNAVAILABLE", 503, "We can't create new looks right now. Please try again later.");
    }
    if (err.code === "moderation_failed" || err.code === "content_policy_violation") {
      return new LookError("PROMPT_REFUSED", 422, "That description couldn't be used. Try changing it and send it again.");
    }
    if (err.status === 404) {
      return new LookError("BAD_REFERENCE", 422, "That look can't be used to make a new one. Please pick another.");
    }
  }
  console.error("AI look: provider error", err instanceof Error ? err.message : err);
  return new LookError("PROVIDER_ERROR", 502, "Something went wrong creating your look. Please try again.");
}

export async function createAiLook(
  userId: string,
  avatarId: string,
  input: CreateAiLookInput,
): Promise<{ lookId: string }> {
  if (!(await aiLooksEnabledFor(userId))) {
    throw new LookError("FEATURE_UNAVAILABLE", 403, "New looks aren't available yet.");
  }

  const avatar = await prisma.avatar.findFirst({
    where: { AND: [{ id: avatarId }, ownAvatarWhere(userId)] },
    select: {
      id: true,
      name: true,
      looks: { select: { id: true, heygenLookId: true, status: true, source: true } },
    },
  });
  if (!avatar) throw new LookError("NOT_FOUND", 404, "Avatar not found.");

  const images = input.referenceImages ?? [];
  if (images.length > 0 && !input.rightsConfirmed) {
    throw new LookError(
      "RIGHTS_NOT_CONFIRMED",
      422,
      "Please confirm you own the photos and no other person appears in them.",
    );
  }

  const reference = avatar.looks.find((l) => l.id === input.referenceLookId);
  if (!reference || reference.source !== "FILMED" || reference.status !== "ready") {
    throw new LookError("BAD_REFERENCE", 422, "Pick one of this avatar's ready filmed looks to start from.");
  }

  const { period, limits } = await accessFor(userId);
  if (limits.kept === 0) {
    throw new LookError("NO_SUBSCRIPTION", 403, "An active subscription is needed to make new looks.");
  }

  // Fast refusal before spending a rate-limit slot or an AI request.
  const early = limitErrors(
    limits,
    await countKept(prisma, avatarId),
    await countMadeThisPeriod(prisma, avatarId, period.periodStart, period.periodEnd),
    period.periodEnd,
  );
  if (early) throw early;

  const rate = await checkRateLimit({ key: `ai-look:${userId}`, ...RATE_LIMIT });
  if (!rate.allowed) {
    throw new LookError("RATE_LIMIT", 429, "You've made several looks in the last hour. Please wait a little and try again.");
  }

  const prompt = input.prompt.trim();
  const check = await checkLookPrompt(prompt);
  if (!check.ok) {
    if (check.kind === "refused") throw new LookError("PROMPT_REFUSED", 422, check.reason);
    throw new LookError("CHECK_UNAVAILABLE", 503, LOOK_CHECK_UNAVAILABLE);
  }

  // Reserve under a per-avatar lock, re-checking both limits.
  const placeholder = `${PENDING_PREFIX}${input.requestId}`;
  const existing = await prisma.aiLookGeneration.findUnique({ where: { heygenLookId: placeholder } });
  if (existing) {
    throw new LookError("PROVIDER_ERROR", 409, "This look is already being made.");
  }
  const reservation = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-look:${avatarId}`}))`;
    const blocked = limitErrors(
      limits,
      await countKept(tx, avatarId),
      await countMadeThisPeriod(tx, avatarId, period.periodStart, period.periodEnd),
      period.periodEnd,
    );
    if (blocked) throw blocked;
    return tx.aiLookGeneration.create({
      data: { userId, avatarId, heygenLookId: placeholder, periodStart: period.periodStart, periodEnd: period.periodEnd },
      select: { id: true },
    });
  });

  const preset = findPreset(input.presetKey);
  const name = preset?.name ?? CUSTOM_LOOK_NAME;

  let imageUrls: string[] = [];
  if (images.length > 0) {
    try {
      imageUrls = await storeReferenceImages(userId, images);
    } catch (err) {
      await prisma.aiLookGeneration.delete({ where: { id: reservation.id } }).catch(() => undefined);
      console.error("AI look: saving reference photos failed", err instanceof Error ? err.message : err);
      throw new LookError("PROVIDER_ERROR", 502, "We couldn't save your photos. Please try again.");
    }
  }

  let heygenLookId: string;
  try {
    ({ lookId: heygenLookId } = await createHeyGenPromptLook({
      referenceLookId: reference.heygenLookId,
      name: `${avatar.name} - ${name} (AI)`,
      prompt,
      aspectRatio: input.aspectRatio,
      idempotencyKey: input.requestId,
      referenceImageUrls: imageUrls,
    }));
  } catch (err) {
    // Nothing was made, so the reservation doesn't count.
    await prisma.aiLookGeneration.delete({ where: { id: reservation.id } }).catch(() => undefined);
    await removeReferenceImages(imageUrls);
    throw providerError(err);
  }

  const look = await prisma.$transaction(async (tx) => {
    await tx.aiLookGeneration.update({ where: { id: reservation.id }, data: { heygenLookId } });
    return tx.avatarLook.create({
      data: {
        avatarId,
        heygenLookId,
        name,
        status: "processing",
        source: "AI",
        prompt,
        presetKey: preset?.key ?? null,
        createdByUserId: userId,
        referenceImageUrls: imageUrls,
        referenceRightsConfirmedAt: imageUrls.length > 0 ? new Date() : null,
      },
      select: { id: true },
    });
  });
  return { lookId: look.id };
}

// Deletes one of the client's own AI looks. Filmed looks can only be removed
// by our team. Scenes that used the look go back to the project's default
// look; past videos keep their file (GeneratedVideo.avatarLookId is SET NULL).
// The monthly count is unaffected: its ai_look_generations row stays.
export async function deleteAiLook(userId: string, avatarId: string, lookId: string): Promise<void> {
  const look = await prisma.avatarLook.findFirst({
    where: { id: lookId, avatar: { AND: [{ id: avatarId }, ownAvatarWhere(userId)] } },
    select: { id: true, source: true, heygenLookId: true, referenceImageUrls: true },
  });
  if (!look) throw new LookError("NOT_FOUND", 404, "Look not found.");
  if (look.source !== "AI") {
    throw new LookError("NOT_AI_LOOK", 422, "Filmed looks can only be removed by our team. Please contact us.");
  }

  await prisma.$transaction([
    prisma.videoScene.updateMany({ where: { avatarLookId: lookId }, data: { avatarLookId: null } }),
    prisma.avatarLook.delete({ where: { id: lookId } }),
  ]);
  await removeReferenceImages(look.referenceImageUrls ?? []);

  try {
    await deleteHeyGenLook(look.heygenLookId);
  } catch (err) {
    console.error(`AI look ${lookId}: removing it from the provider failed`, err instanceof Error ? err.message : err);
  }
}

// Called by the look sync when the provider reports an AI look as failed:
// keeps its reason for the client, and stops it counting against the month.
export async function recordAiLookFailure(heygenLookId: string, message: string | null): Promise<void> {
  await prisma.aiLookGeneration.updateMany({ where: { heygenLookId, refunded: false }, data: { refunded: true } });
  if (message) {
    await prisma.avatarLook.updateMany({
      where: { heygenLookId, source: "AI", generationError: null },
      data: { generationError: message.slice(0, 300) },
    });
  }
}

export type LookStartOption = {
  id: string;
  name: string;
  previewUrl: string | null;
  filmedLooks: { id: string; name: string; previewUrl: string | null }[];
  usage: AiLookUsage;
};

// The client's own avatars that have a ready filmed look to start an AI look
// from, with their limits — for one-click looks such as the Christmas banner.
export async function lookStartOptions(userId: string): Promise<LookStartOption[]> {
  const avatars = await prisma.avatar.findMany({
    where: ownAvatarWhere(userId),
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      previewUrl: true,
      looks: {
        where: { source: "FILMED", status: "ready" },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: { id: true, name: true, previewUrl: true },
      },
    },
  });
  const withLooks = avatars.filter((a) => a.looks.length > 0);
  const usage = await aiLookUsageFor(userId, withLooks.map((a) => a.id));
  return withLooks.map((a) => ({
    id: a.id,
    name: a.name,
    previewUrl: a.looks[0]?.previewUrl ?? a.previewUrl,
    filmedLooks: a.looks,
    usage: usage[a.id],
  }));
}
