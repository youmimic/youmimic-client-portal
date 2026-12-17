import type { VideoEngine } from "@/app/generated/prisma/enums";
import { estimateDurationSeconds } from "@/lib/heygen/duration-estimate";
import { creditsForDurationMilli } from "@/lib/heygen/credits";
import { estimatedCostCents } from "@/lib/heygen/pricing";

// Client-safe helpers shared by the video workspace, the video page and the
// videos list, so labels and estimates stay identical everywhere.

export type VideoStatus = "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
export type VideoEngineValue = VideoEngine;

export const STATUS_LABEL: Record<VideoStatus, string> = {
  PENDING: "Queued",
  PROCESSING: "Processing",
  COMPLETED: "Ready",
  FAILED: "Failed",
};

// What clients see for each engine. The stored values (and what we send the
// provider) keep the provider's model names; clients see quality tiers.
// Since 2026-12-05 Pro and Ultra are Avatar 6 (Turbo and full); the older
// Avatar IV and V stay available under "More options" as the Classic tiers.
export const ENGINE_LABEL: Record<VideoEngineValue, string> = {
  AVATAR_III: "Standard",
  AVATAR_6_TURBO: "Pro",
  AVATAR_6: "Ultra",
  AVATAR_IV: "Classic Pro",
  AVATAR_V: "Classic Ultra",
};

export const ASPECT_RATIO_LABEL: Record<string, string> = {
  "16:9": "Landscape 16:9",
  "9:16": "Vertical 9:16",
  "1:1": "Square 1:1",
  "4:5": "Portrait 4:5",
};

// Where each format works best, shown under the format choices so clients
// can pick without knowing the ratios (owner's request, 2026-12-16).
export const ASPECT_RATIO_BEST_FOR: Record<string, string> = {
  "16:9": "Websites, YouTube, presentations and LinkedIn",
  "9:16": "Reels, TikTok, YouTube Shorts and Stories",
  "1:1": "Social feeds and LinkedIn or Facebook posts",
  "4:5": "Instagram and Facebook feed posts",
};

// The same for resolution; "default" is no resolution chosen (the provider's
// usual size for the chosen quality).
export const RESOLUTION_HINT: Record<string, string> = {
  default: "The usual size for the chosen quality",
  "720p": "Smaller files, quick to upload and share",
  "1080p": "Full HD, sharp on phones, laptops and TVs",
  "4k": "For large screens. Standard quality only",
};

export function isInProgress(status: VideoStatus): boolean {
  return status === "PENDING" || status === "PROCESSING";
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat("en-AU", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}m ${s.toString().padStart(2, "0")}s` : `${s}s`;
}

export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function wordCount(script: string): number {
  return script.trim().split(/\s+/).filter(Boolean).length;
}

export type GenerationEstimate = {
  durationSeconds: number;
  credits: number;
  costCents: number;
  waitMinutesLow: number;
  waitMinutesHigh: number;
};

// Same inputs the server uses to reserve credits (see lib/usage/ledger.ts),
// so what the user sees before submitting matches what gets reserved. The
// wait range is a rough guide only: the provider gives no queue-time figure.
export function estimateGeneration(
  script: string,
  engine: VideoEngineValue,
  resolution?: string | null,
): GenerationEstimate {
  const durationSeconds = estimateDurationSeconds(script);
  const minutes = durationSeconds / 60;
  return {
    durationSeconds,
    credits: creditsForDurationMilli(engine as VideoEngine, durationSeconds) / 1000,
    costCents: estimatedCostCents(engine as VideoEngine, durationSeconds, resolution),
    waitMinutesLow: Math.max(1, Math.ceil(minutes)),
    waitMinutesHigh: Math.max(3, Math.ceil(minutes * 4)),
  };
}

// How long a render usually takes, fitted on real production renders
// (2026-11-30, 54 Avatar III videos): about 135 s of start-up plus 1.76 s per
// second of video. Slower engines and 4K are scaled up (little data yet;
// Avatar 6 from single 3 s test clips on 2026-12-05: about 170 s, Turbo
// about 150 s, Avatar IV about 470 s).
// Only used for the *estimated* progress bar: the provider reports no
// progress of its own (just pending/processing/completed/failed), and real
// times vary a lot (1 to 9 minutes for short videos).
const RENDER_BASE_SECONDS = 135;
const RENDER_SECONDS_PER_VIDEO_SECOND = 1.76;
const ENGINE_RENDER_FACTOR: Record<VideoEngineValue, number> = { AVATAR_III: 1, AVATAR_IV: 3, AVATAR_V: 1.5, AVATAR_6: 1.25, AVATAR_6_TURBO: 1.1 };

export function expectedRenderSeconds(script: string, engine: VideoEngineValue, resolution?: string | null): number {
  const videoSeconds = estimateDurationSeconds(script);
  const base = RENDER_BASE_SECONDS + RENDER_SECONDS_PER_VIDEO_SECOND * videoSeconds;
  return Math.round(base * (ENGINE_RENDER_FACTOR[engine] ?? 1) * (resolution === "4k" ? 1.5 : 1));
}

// Estimated progress for a render: fast at first, about 75% at the expected
// time, then creeping towards 95% and never past it until the video is
// actually done (the card then shows the finished video instead).
const PROGRESS_CAP = 95;
const PROGRESS_AT_EXPECTED = 75;
const PROGRESS_RATE = Math.log(PROGRESS_CAP / (PROGRESS_CAP - PROGRESS_AT_EXPECTED));

export function estimatedProgressPercent(elapsedSeconds: number, expectedSeconds: number): number {
  if (expectedSeconds <= 0) return 3;
  const p = PROGRESS_CAP * (1 - Math.exp((-PROGRESS_RATE * Math.max(0, elapsedSeconds)) / expectedSeconds));
  return Math.max(3, Math.min(PROGRESS_CAP, Math.floor(p)));
}

// One quick-pick voice: the voice of another avatar the person can use.
// `label` is what the picker row shows (the avatar's name, plus the look
// when that avatar has more than one voice); `voiceName` is what gets saved
// and shown once picked. `shared` marks avatars from the shared library
// (Avatar.isPublic) so they can be listed apart from the person's own.
export type VoiceShortcut = { voiceId: string; label: string; voiceName: string; shared: boolean };

// Lets a narration voice be picked by "which avatar sounds like this" rather
// than hunting HeyGen's full generic voice catalogue for a name you don't
// actually know — the real use case being a photo avatar borrowing a
// digital twin's voice, or narrating an IMAGE/VIDEO scene with one of the
// account's own avatar voices. One avatar can have several looks with
// different default voices (confirmed live: two looks on the same real
// avatar had different default_voice_id values), so this dedupes by voice
// id per avatar and only disambiguates by look name when that avatar
// genuinely has more than one distinct voice. A voice already offered (own
// avatars come first) isn't repeated under another avatar.
export function avatarVoiceShortcuts(
  avatars: { id: string; name: string; isPublic?: boolean; looks: { name: string; defaultVoiceId?: string | null }[] }[],
): VoiceShortcut[] {
  const ordered = [...avatars.filter((a) => !a.isPublic), ...avatars.filter((a) => a.isPublic)];
  const offered = new Set<string>();
  const shortcuts: VoiceShortcut[] = [];
  for (const avatar of ordered) {
    const voiceIdToLookName = new Map<string, string>();
    for (const look of avatar.looks) {
      if (look.defaultVoiceId && !voiceIdToLookName.has(look.defaultVoiceId)) {
        voiceIdToLookName.set(look.defaultVoiceId, look.name);
      }
    }
    const distinct = [...voiceIdToLookName.entries()];
    for (const [voiceId, lookName] of distinct) {
      if (offered.has(voiceId)) continue;
      offered.add(voiceId);
      const single = distinct.length === 1;
      shortcuts.push({
        voiceId,
        label: single ? avatar.name : `${avatar.name} (${lookName})`,
        voiceName: single ? `${avatar.name}'s voice` : `${avatar.name}'s voice (${lookName})`,
        shared: Boolean(avatar.isPublic),
      });
    }
  }
  return shortcuts;
}

// Catalogue names look like "Francesca - Clear & Friendly". Split them so the
// description isn't cut off: the name on the first line, the description with
// the language and gender on the second.
export function splitVoiceName(name: string): { title: string; description: string | null } {
  const at = name.indexOf(" - ");
  if (at <= 0) return { title: name.trim(), description: null };
  const description = name.slice(at + 3).trim();
  return { title: name.slice(0, at).trim(), description: description || null };
}

export function videoTitle(video: { title: string | null; script: string }): string {
  if (video.title) return video.title;
  const firstLine = video.script.trim().split("\n")[0] ?? "";
  return firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine || "Untitled video";
}
