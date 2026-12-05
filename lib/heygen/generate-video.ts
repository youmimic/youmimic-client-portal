import prisma from "@/lib/prisma";
import { friendlyVideoError } from "@/lib/video-errors";
import {
  getHeyGenVideoStatus,
  createHeyGenVideo,
  createHeyGenStudioVideo,
  HeyGenApiError,
  PUBLIC_AVATAR_VOICE_LOCALE,
  type HeyGenEngine,
} from "@/lib/heygen";
import type { VideoEngine, VideoGenerationStatus } from "@/app/generated/prisma/enums";
import { estimatedCostCents } from "@/lib/heygen/pricing";
import { reserveCreditsForGeneration, releaseReservation, reconcileCredits, releaseReservationForVideo } from "@/lib/usage/ledger";
import { avatarAccessWhere } from "@/lib/avatar-access";
import {
  BACKGROUND_REJECTED_MESSAGE,
  BackgroundMediaError,
  isBackgroundRemovalRejection,
  lookRecordForHeyGenLook,
  markLookBackgroundUnsupported,
} from "@/lib/backgrounds/media";
import { adjustedBackgroundUrl } from "@/lib/backgrounds/renditions";
import { backgroundsEnabledFor } from "@/lib/backgrounds/access";
import type { BackgroundAdjust } from "@/lib/backgrounds/adjust";
import { defaultVoiceForLook } from "@/lib/heygen/look-voice";

// Maps the lowercase HeyGen API value (also what lib/validations/video.ts's
// generateVideoSchema accepts from the client) to the Prisma enum value
// stored on GeneratedVideo.engine.
const ENGINE_TO_PRISMA: Record<HeyGenEngine, VideoEngine> = {
  avatar_iii: "AVATAR_III" as VideoEngine,
  avatar_iv: "AVATAR_IV" as VideoEngine,
  avatar_v: "AVATAR_V" as VideoEngine,
  avatar_6: "AVATAR_6" as VideoEngine,
  avatar_6_turbo: "AVATAR_6_TURBO" as VideoEngine,
};

// Optional workspace settings. Every field is optional so callers that only
// have a script keep the original behaviour (provider defaults, and the
// chosen look's own default voice).
export type GenerateVideoOptions = {
  title?: string;
  aspectRatio?: string;
  resolution?: string;
  voiceId?: string;
  voiceName?: string;
  // A photo/video (BackgroundMedia id, owned by the user) shown behind the
  // avatar. Only for looks marked SUPPORTED for background removal.
  backgroundMediaId?: string;
  // Photo adjustments for that background (ignored for videos).
  backgroundAdjust?: BackgroundAdjust;
};

export type GenerateVideoResult =
  | { ok: true; generatedVideoId: string }
  | {
      ok: false;
      code: "AVATAR_NOT_READY" | "NO_VOICE" | "HEYGEN_ERROR" | "BACKGROUND_NOT_SUPPORTED";
      error: string;
    }
  | {
      ok: false;
      code: "OVER_LIMIT";
      error: string;
      // Millicredits and an ISO date, so the UI can show a usable
      // credit-limit state instead of only the message text.
      creditsUsedMilli: number;
      creditsLimitMilli: number;
      periodEnd: string;
    };

function callbackUrl(): string | undefined {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!appUrl || appUrl.includes("localhost")) return undefined; // HeyGen can't reach a local URL
  return `${appUrl}/api/webhooks/heygen`;
}

// Avatar Studio — script plus optional title, format, resolution and voice. Kicks off one HeyGen video job
// and records it immediately (status PROCESSING — HeyGen has no separate
// "queued" state); completion is picked up by the webhook receiver, with
// the status-refresh route as a manual fallback for whenever the webhook
// endpoint isn't registered against this environment yet.
//
// avatarLookId selects which of the avatar's looks to render with — required
// for avatars imported from HeyGen (which always have at least one look).
// Avatars linked via the legacy manual admin flow have no looks at all and
// fall back to generating directly off Avatar.heygenAvatarId.
export async function generateAvatarVideo(
  userId: string,
  avatarId: string,
  script: string,
  avatarLookId?: string,
  engine: HeyGenEngine = "avatar_iii",
  options: GenerateVideoOptions = {},
): Promise<GenerateVideoResult> {
  const avatar = await prisma.avatar.findFirst({
    where: { id: avatarId, ...avatarAccessWhere(userId) },
    select: {
      id: true,
      heygenAvatarId: true,
      status: true,
      isPublic: true,
      looks: { select: { id: true, heygenLookId: true, status: true, backgroundRemoval: true } },
    },
  });

  if (!avatar) {
    return { ok: false, code: "AVATAR_NOT_READY", error: "This avatar isn't ready to generate videos from yet." };
  }

  let heygenLookId: string | null;
  let resolvedLookId: string | null;
  let lookBackgroundRemoval: string | null = null;
  // The look record whose background setting applies (the same as
  // resolvedLookId, or for an avatar without looks of its own, the record of
  // the HeyGen look it points at).
  let backgroundLookId: string | null = null;

  if (avatar.looks.length > 0) {
    const look = avatarLookId ? avatar.looks.find((l) => l.id === avatarLookId) : undefined;
    if (!look || look.status !== "ready") {
      return { ok: false, code: "AVATAR_NOT_READY", error: "Pick a ready look to generate a video with." };
    }
    heygenLookId = look.heygenLookId;
    resolvedLookId = look.id;
    lookBackgroundRemoval = look.backgroundRemoval;
    backgroundLookId = look.id;
  } else {
    if (!avatar.heygenAvatarId || avatar.status !== "ready") {
      return { ok: false, code: "AVATAR_NOT_READY", error: "This avatar isn't ready to generate videos from yet." };
    }
    heygenLookId = avatar.heygenAvatarId;
    resolvedLookId = null;
    // E.g. an admin's "Test avatar" copy: same HeyGen look as the client's
    // avatar, so the same background support.
    if (options.backgroundMediaId) {
      const record = await lookRecordForHeyGenLook(heygenLookId);
      lookBackgroundRemoval = record?.backgroundRemoval ?? null;
      backgroundLookId = record?.id ?? null;
    }
  }

  // A voice picked in the workspace wins; otherwise the look's own default
  // voice, or one borrowed from another look of the same avatar.
  let voiceId: string | null = options.voiceId ?? null;
  if (!voiceId) {
    try {
      voiceId = await defaultVoiceForLook(heygenLookId);
    } catch (err) {
      const message = err instanceof HeyGenApiError ? err.message : "Unknown error";
      console.error("Avatar look-up failed:", message);
      return { ok: false, code: "HEYGEN_ERROR", error: friendlyVideoError(message) };
    }
  }

  if (!voiceId) {
    return { ok: false, code: "NO_VOICE", error: "This avatar has no default voice set up yet." };
  }

  // A custom background: checked before credits are reserved. An avatar
  // without looks of its own uses its HeyGen look's record (above), and is
  // refused when there isn't one.
  let background: { kind: "image" | "video"; url: string } | null = null;
  if (options.backgroundMediaId) {
    const media = await prisma.backgroundMedia.findFirst({
      where: { id: options.backgroundMediaId, userId },
      select: { kind: true, url: true },
    });
    if (!media) {
      return { ok: false, code: "BACKGROUND_NOT_SUPPORTED", error: "That background isn't available on your account. Upload it again." };
    }
    if (lookBackgroundRemoval !== "SUPPORTED" || !(await backgroundsEnabledFor(userId))) {
      return { ok: false, code: "BACKGROUND_NOT_SUPPORTED", error: BACKGROUND_REJECTED_MESSAGE };
    }
    try {
      background = {
        kind: media.kind === "VIDEO" ? "video" : "image",
        url: await adjustedBackgroundUrl(userId, options.backgroundMediaId, options.backgroundAdjust ?? null),
      };
    } catch (err) {
      if (!(err instanceof BackgroundMediaError)) console.error("Preparing a background failed:", err);
      return {
        ok: false,
        code: "BACKGROUND_NOT_SUPPORTED",
        error: err instanceof BackgroundMediaError ? err.message : "Couldn't prepare the background. Please try again.",
      };
    }
  }

  const prismaEngine = ENGINE_TO_PRISMA[engine];

  // Reserve credits before ever calling HeyGen — HeyGen doesn't report a
  // video's duration until it completes, so the only way to block "the
  // request that would push someone over their limit" (rather than just
  // the next one after) is to estimate and reserve upfront. See
  // lib/usage/ledger.ts.
  const reservation = await reserveCreditsForGeneration({ userId, engine: prismaEngine, script });
  if (!reservation.ok) {
    return {
      ok: false,
      code: "OVER_LIMIT",
      error: `You've used all your video credits for this billing period (resets ${reservation.periodEnd.toDateString()}).`,
      creditsUsedMilli: reservation.creditsUsedMilli,
      creditsLimitMilli: reservation.creditsLimitMilli,
      periodEnd: reservation.periodEnd.toISOString(),
    };
  }

  // Created before calling the provider, not after — so the row (and the
  // ledger entry's link to it) already exists by the time any webhook could
  // possibly reference it. heygenVideoId/status only arrive once the
  // provider actually accepts the job, via the update below. See
  // app/api/webhooks/heygen/route.ts's own comment on the matching half of
  // this fix.
  const generatedVideo = await prisma.generatedVideo.create({
    data: {
      userId,
      avatarId: avatar.id,
      avatarLookId: resolvedLookId,
      script,
      status: "PENDING" as VideoGenerationStatus,
      engine: prismaEngine,
      title: options.title,
      aspectRatio: options.aspectRatio,
      resolution: options.resolution,
      voiceId: options.voiceId,
      voiceName: options.voiceName,
      backgroundUrl: background?.url,
    },
    select: { id: true },
  });

  await prisma.usageLedgerEntry.update({
    where: { id: reservation.ledgerEntryId },
    data: { videoId: generatedVideo.id },
  });

  try {
    const voiceLocale = avatar.isPublic ? PUBLIC_AVATAR_VOICE_LOCALE : undefined;
    // With a background, a one-scene studio job: the single-avatar request
    // only accepts colour/image backgrounds (confirmed with safe probes,
    // 2026-11-26: "Input should be 'color' or 'image'"), while a studio
    // scene takes photo and video alike, and both were verified with real
    // renders. Without one, the original single-avatar request, unchanged.
    const { video_id } = background
      ? await createHeyGenStudioVideo({
          scenes: [{ kind: "avatar", avatarId: heygenLookId, script, voiceId, voiceLocale, background }],
          engine,
          callbackUrl: callbackUrl(),
          title: options.title,
          aspectRatio: options.aspectRatio,
          resolution: options.resolution,
        })
      : await createHeyGenVideo({
          avatarId: heygenLookId,
          script,
          voiceId,
          engine,
          callbackUrl: callbackUrl(),
          title: options.title,
          aspectRatio: options.aspectRatio,
          resolution: options.resolution,
          voiceLocale,
        });

    await prisma.generatedVideo.update({
      where: { id: generatedVideo.id },
      data: { status: "PROCESSING" as VideoGenerationStatus, heygenVideoId: video_id },
    });

    return { ok: true, generatedVideoId: generatedVideo.id };
  } catch (err) {
    const message = err instanceof HeyGenApiError ? err.message : "Unknown error";

    // HeyGen never accepted the job — give the reserved credits back rather
    // than counting them against this billing period.
    await releaseReservation(reservation.ledgerEntryId);

    // Updates the row created above rather than creating a second one — it
    // already exists (and is already linked from the ledger entry).
    await prisma.generatedVideo.update({
      where: { id: generatedVideo.id },
      data: { status: "FAILED" as VideoGenerationStatus, errorMessage: message },
    });

    if (background && backgroundLookId && isBackgroundRemovalRejection(message)) {
      await markLookBackgroundUnsupported(backgroundLookId);
      return { ok: false, code: "BACKGROUND_NOT_SUPPORTED", error: BACKGROUND_REJECTED_MESSAGE };
    }
    // The provider's own text stays on the video row for admins; people get a plain message.
    return { ok: false, code: "HEYGEN_ERROR", error: friendlyVideoError(message) };
  }
}

export type RefreshResult =
  | { ok: true; status: VideoGenerationStatus; videoUrl: string | null }
  | { ok: false; code: "NOT_FOUND" | "HEYGEN_ERROR"; error: string };

export type ReconcileVideoResult =
  | { ok: true; status: VideoGenerationStatus; videoUrl: string | null }
  | { ok: false; error: string };

// The one place that actually talks to HeyGen to find out a video's real
// status and writes the result back — used by the webhook handler
// (app/api/webhooks/heygen/route.ts), refreshGeneratedVideoStatus below,
// and sweepStuckGenerations further down, so this logic (and any fix to
// it, like the completedAt timestamp below) only ever needs to be correct
// in one place.
export async function reconcileVideoWithHeyGen(
  row: { id: string; heygenVideoId: string; engine: VideoEngine; resolution: string | null },
  opts: { webhookEventId?: string } = {},
): Promise<ReconcileVideoResult> {
  try {
    const remote = await getHeyGenVideoStatus(row.heygenVideoId);
    const mapped = mapRemoteStatus(remote.status);

    // duration/cost only meaningful once actually completed — HeyGen's
    // status response has no cost field at all, so cost is always derived
    // from duration x this row's own engine rate (see lib/heygen/pricing.ts).
    const isCompleted = mapped === "COMPLETED";
    const isFailed = mapped === "FAILED";
    const durationSeconds = isCompleted ? (remote.duration ?? undefined) : undefined;

    // Use HeyGen's own completion timestamp when it gives us one, not the
    // moment we happen to be reconciling — a video reconciled late (a
    // missed webhook, the daily sweep, a page-load refresh long after the
    // fact) would otherwise show a "finished" time hours after it actually
    // finished. Falls back to now only if HeyGen doesn't provide one
    // (confirmed present on a real "completed" response; not yet confirmed
    // on a "failed" one).
    const completedAt =
      isCompleted || isFailed
        ? remote.completed_at
          ? new Date(remote.completed_at * 1000)
          : new Date()
        : undefined;

    const updated = await prisma.generatedVideo.update({
      where: { id: row.id },
      data: {
        status: mapped,
        // Stored separately, not one-or-the-other — HeyGen renders these as
        // two distinct files when captions were requested (absent, not
        // null, otherwise — see HeyGenVideoStatus.captioned_video_url), so
        // the player can let the viewer toggle between them rather than us
        // picking one.
        videoUrl: remote.video_url ?? undefined,
        captionedVideoUrl: remote.captioned_video_url ?? undefined,
        thumbnailUrl: remote.thumbnail_url ?? undefined,
        errorMessage: isFailed ? (remote.error?.message ?? "Video generation failed") : undefined,
        completedAt,
        lastWebhookEventId: opts.webhookEventId ?? undefined,
        durationSeconds,
        estimatedCostCents:
          durationSeconds !== undefined
            ? estimatedCostCents(row.engine, durationSeconds, row.resolution)
            : undefined,
      },
      select: { status: true, videoUrl: true },
    });

    if (isCompleted && durationSeconds !== undefined) {
      await reconcileCredits({ videoId: row.id, engine: row.engine, actualDurationSeconds: durationSeconds });
    } else if (isFailed) {
      await releaseReservationForVideo(row.id);
    }

    return { ok: true, status: updated.status, videoUrl: updated.videoUrl };
  } catch (err) {
    const message = err instanceof HeyGenApiError ? err.message : "Unknown error";
    return { ok: false, error: message };
  }
}

// On-demand fallback for whenever the webhook hasn't fired yet (or isn't
// registered against this environment at all) — re-fetches authoritative
// state from HeyGen rather than trusting anything the caller already has.
export async function refreshGeneratedVideoStatus(generatedVideoId: string, userId: string): Promise<RefreshResult> {
  const row = await prisma.generatedVideo.findFirst({
    where: { id: generatedVideoId, userId },
    select: { id: true, heygenVideoId: true, status: true, engine: true, resolution: true },
  });

  if (!row) return { ok: false, code: "NOT_FOUND", error: "Not found" };
  if (!row.heygenVideoId || row.status === "COMPLETED" || row.status === "FAILED") {
    return { ok: true, status: row.status, videoUrl: null };
  }

  const result = await reconcileVideoWithHeyGen({
    id: row.id,
    heygenVideoId: row.heygenVideoId,
    engine: row.engine,
    resolution: row.resolution,
  });
  if (!result.ok) {
    console.error("Video status check failed:", result.error);
    return { ok: false, code: "HEYGEN_ERROR", error: "Couldn't reach the video service just now. We'll keep trying." };
  }
  return { ok: true, status: result.status, videoUrl: result.videoUrl };
}

// Server-side "don't show stale status" helper for page loads. Without
// this, a PENDING/PROCESSING row only ever gets refreshed by the webhook
// (can be missed — see app/api/webhooks/heygen/route.ts), by client-side
// polling (only runs while that exact page is open in a tab), or by the
// once-daily stuck-generation sweep (sweepStuckGenerations below, which can
// take up to ~24h to catch something). Someone who queues a video, closes
// the tab, and checks back later from the videos list or a bookmark — not
// watching the in-progress loader — would otherwise see whatever was true
// at page-load time, stale for as long as nothing else happened to refresh
// it. Calling this on every relevant page load closes that gap directly.
// Best-effort: a page load should never break because HeyGen is slow or
// briefly unavailable — on failure this just leaves the DB (and therefore
// the page) showing whatever was already there, same as if this call were
// never made.
export async function refreshIfInProgress(
  row: { id: string; status: VideoGenerationStatus },
  userId: string,
): Promise<void> {
  if (row.status !== "PENDING" && row.status !== "PROCESSING") return;
  try {
    await refreshGeneratedVideoStatus(row.id, userId);
  } catch (err) {
    console.error(`Best-effort status refresh failed for video ${row.id}:`, err);
  }
}

function mapRemoteStatus(status: string): VideoGenerationStatus {
  switch (status) {
    case "completed":
      return "COMPLETED" as VideoGenerationStatus;
    case "failed":
      return "FAILED" as VideoGenerationStatus;
    case "processing":
      return "PROCESSING" as VideoGenerationStatus;
    default:
      return "PENDING" as VideoGenerationStatus;
  }
}

// HeyGen's video/thumbnail URLs are signed with an `Expires` query param
// (unix seconds) — confirmed against real stored rows to be roughly a
// 7-day window from generation. Returns null if the URL has no such param
// (unexpected shape) rather than treating that as "expired", so a parsing
// surprise doesn't cause needless refresh churn.
function getUrlExpiryMs(url: string): number | null {
  try {
    const expires = new URL(url).searchParams.get("Expires");
    if (!expires) return null;
    const seconds = Number(expires);
    return Number.isFinite(seconds) ? seconds * 1000 : null;
  } catch {
    return null;
  }
}

const EXPIRY_REFRESH_BUFFER_MS = 24 * 60 * 60 * 1000; // refresh a day ahead of actual expiry

// Shared by the cron sweep and the single-video manual refresh below —
// re-fetches a COMPLETED video's status from HeyGen (which returns the
// same underlying file(s) with freshly-signed URLs) and updates only
// videoUrl/captionedVideoUrl/thumbnailUrl; status/duration/cost are already
// final for a COMPLETED row and untouched here. Refreshes both URLs the
// same way reconcileVideoWithHeyGen stores them initially — without this, a
// captioned video's toggle would quietly lose its captioned option the
// next time its signed URL expires and gets healed (~weekly, see
// getUrlExpiryMs).
async function refetchVideoUrlFields(row: { id: string; heygenVideoId: string }) {
  const remote = await getHeyGenVideoStatus(row.heygenVideoId);
  return prisma.generatedVideo.update({
    where: { id: row.id },
    data: {
      videoUrl: remote.video_url ?? undefined,
      captionedVideoUrl: remote.captioned_video_url ?? undefined,
      thumbnailUrl: remote.thumbnail_url ?? undefined,
    },
    select: { videoUrl: true, captionedVideoUrl: true, thumbnailUrl: true },
  });
}

export type RefreshExpiringUrlsResult = {
  checked: number;
  refreshed: number;
  failed: { generatedVideoId: string; error: string }[];
};

// Cron-triggered (see vercel.json) sweep of already-COMPLETED videos whose
// stored HeyGen URL has expired or is about to. Deliberately separate from
// refreshGeneratedVideoStatus above, which is a PENDING/PROCESSING-only
// polling fallback and short-circuits immediately for COMPLETED rows — that
// function was never meant to (and doesn't) re-sign a stale COMPLETED URL.
export async function refreshExpiringVideoUrls(): Promise<RefreshExpiringUrlsResult> {
  const rows = await prisma.generatedVideo.findMany({
    where: {
      status: "COMPLETED",
      videoUrl: { not: null },
      heygenVideoId: { not: null },
    },
    select: { id: true, heygenVideoId: true, videoUrl: true },
  });

  const now = Date.now();
  const dueForRefresh = rows.filter((row) => {
    const expiryMs = getUrlExpiryMs(row.videoUrl!);
    return expiryMs === null || expiryMs - now < EXPIRY_REFRESH_BUFFER_MS;
  });

  const failed: RefreshExpiringUrlsResult["failed"] = [];
  let refreshed = 0;

  for (const row of dueForRefresh) {
    try {
      await refetchVideoUrlFields({ id: row.id, heygenVideoId: row.heygenVideoId! });
      refreshed += 1;
    } catch (err) {
      const message = err instanceof HeyGenApiError ? err.message : "Unknown error";
      failed.push({ generatedVideoId: row.id, error: message });
    }
  }

  return { checked: dueForRefresh.length, refreshed, failed };
}

// A webhook delivery that's missed for any reason (the delivery race
// between our own GeneratedVideo.create() and a very fast HeyGen render —
// see app/api/webhooks/heygen/route.ts's local-row lookup — a signature
// failure, a dropped delivery, anything) leaves a video stuck at PENDING/
// PROCESSING forever, with no automated path back: refreshExpiringVideoUrls
// above only ever touches already-COMPLETED rows, and the only other paths
// (an open browser tab polling, or someone manually revisiting the page)
// require a person to actually be looking. This is the reconciliation
// sweep that closes that gap.
const STUCK_GENERATION_THRESHOLD_MS = 30 * 60 * 1000; // 30 minutes

export type SweepStuckGenerationsResult = {
  checked: number;
  resolved: number; // now COMPLETED or FAILED
  stillProcessing: number; // genuinely still rendering — left alone
  failed: { generatedVideoId: string; error: string }[];
};

// Threshold checked against real completion data (2026-11-07): p90 ~6 min,
// max ~12 min across 31 clean (non-stuck) completions — 30 minutes is well
// past any real render time seen so far, so this only ever catches rows
// that are actually stuck, never one that's merely slow.
export async function sweepStuckGenerations(): Promise<SweepStuckGenerationsResult> {
  const cutoff = new Date(Date.now() - STUCK_GENERATION_THRESHOLD_MS);

  const stuck = await prisma.generatedVideo.findMany({
    where: {
      status: { in: ["PENDING", "PROCESSING"] as VideoGenerationStatus[] },
      heygenVideoId: { not: null },
      createdAt: { lte: cutoff },
    },
    select: { id: true, heygenVideoId: true, engine: true, resolution: true },
  });

  let resolved = 0;
  let stillProcessing = 0;
  const failed: SweepStuckGenerationsResult["failed"] = [];

  for (const row of stuck) {
    const result = await reconcileVideoWithHeyGen({
      id: row.id,
      heygenVideoId: row.heygenVideoId!,
      engine: row.engine,
      resolution: row.resolution,
    });

    if (!result.ok) {
      failed.push({ generatedVideoId: row.id, error: result.error });
    } else if (result.status === "COMPLETED" || result.status === "FAILED") {
      resolved++;
    } else {
      // Genuinely still processing on HeyGen's side — leave it, the next
      // sweep (or an open tab's own polling) will catch it when it's done.
      stillProcessing++;
    }
  }

  return { checked: stuck.length, resolved, stillProcessing, failed };
}

export type RefreshVideoUrlResult =
  | { ok: true; videoUrl: string | null; thumbnailUrl: string | null }
  | { ok: false; code: "NOT_FOUND" | "NOT_COMPLETED" | "HEYGEN_ERROR"; error: string };

// Manual "just in case" fallback for a single COMPLETED video — the cron
// sweep above normally catches an expiring URL automatically, but Vercel
// Hobby's cron only runs once daily, so this gives an immediate on-demand
// path too, exposed as a "Refresh video" button in the dashboard.
export async function refreshVideoUrl(generatedVideoId: string, userId: string): Promise<RefreshVideoUrlResult> {
  const row = await prisma.generatedVideo.findFirst({
    where: { id: generatedVideoId, userId },
    select: { id: true, heygenVideoId: true, status: true },
  });

  if (!row) return { ok: false, code: "NOT_FOUND", error: "Not found" };
  if (row.status !== "COMPLETED" || !row.heygenVideoId) {
    return { ok: false, code: "NOT_COMPLETED", error: "Video isn't ready yet" };
  }

  try {
    const updated = await refetchVideoUrlFields({ id: row.id, heygenVideoId: row.heygenVideoId });
    return { ok: true, videoUrl: updated.videoUrl, thumbnailUrl: updated.thumbnailUrl };
  } catch (err) {
    const message = err instanceof HeyGenApiError ? err.message : "Unknown error";
    console.error("Video link refresh failed:", message);
    return { ok: false, code: "HEYGEN_ERROR", error: "Couldn't reach the video service just now. Please try again in a moment." };
  }
}
