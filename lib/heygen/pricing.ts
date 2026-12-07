import type { VideoEngine } from "@/app/generated/prisma/enums";

// Per-second USD rates for Digital Twin avatars. Re-measured 2026-12-05 from
// HeyGen's request log (GET /v3/requests lists each job's actual charge;
// the job id is the video id, with a "-general" suffix for Avatar III and
// studio jobs):
// - AVATAR_III: 14 single videos, 662 s, $6.85 in all (about $0.0104/s;
//   long videos land on $0.01/s). Was 0.012.
// - AVATAR_V: two 1080p single videos, 36 s each, $4.33 and $4.20 (about
//   $0.12/s). Was 0.0667, so Ultra costs were undercounted by about 45%.
// - AVATAR_IV, AVATAR_6, AVATAR_6_TURBO: one 1080p test clip each, same
//   script and look, charged $0.25 (3.16 s), $0.30 and $0.15 (3.04 s).
//   HeyGen appears to bill whole seconds, giving $0.0833, $0.10 and $0.05.
// Short clips cost a little more per second (charges are in steps of about
// 1.7c). Only new generations pick up a changed rate — GeneratedVideo rows
// store their own estimatedCostCents.
export const ENGINE_RATE_USD_PER_SECOND: Record<VideoEngine, number> = {
  AVATAR_III: 0.0104,
  AVATAR_IV: 0.0833,
  AVATAR_V: 0.12,
  AVATAR_6: 0.1,
  AVATAR_6_TURBO: 0.05,
};

// 4K output is only documented as available for Avatar III on Digital
// Twin/Studio avatar looks (developers.heygen.com/reference/create-video) —
// Avatar IV/V aren't documented as supporting it, so no rate is defined for
// them here; callers should prevent that combination rather than silently
// fall back to the standard rate. Derived from a single clean isolated
// live sample (1.80s billed at $0.05, confirmed via the same before/after
// portal-balance method as the standard rate above) — about 2.3x the
// standard AVATAR_III rate. One sample is thin; revisit if more data comes
// in.
export const AVATAR_III_4K_RATE_USD_PER_SECOND = 0.0277;

export function estimatedCostCents(
  engine: VideoEngine,
  durationSeconds: number,
  resolution?: string | null,
): number {
  const rate =
    engine === "AVATAR_III" && resolution === "4k"
      ? AVATAR_III_4K_RATE_USD_PER_SECOND
      : ENGINE_RATE_USD_PER_SECOND[engine];
  const usd = rate * durationSeconds;
  return Math.round(usd * 100);
}
