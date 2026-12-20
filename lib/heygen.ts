const HEYGEN_API_BASE = "https://api.heygen.com";

// Applied to every generation that uses a public/shared Avatar (see
// lib/avatar-access.ts) — their voices otherwise render in a generic/US
// accent by default. Confirmed live (2026-11-16): an A/B test with and
// without this set on the same avatar/voice/script produced an audibly
// different accent, so this is a real behavioural fix, not just
// accepted-but-ignored metadata.
export const PUBLIC_AVATAR_VOICE_LOCALE = "en-AU";

// Matches GET /v3/avatars/looks/{look_id}. For older avatars, this
// "look_id" was confirmed identical to Avatar.heygenAvatarId (the v2
// list-avatars endpoint's avatar_id) — but that stopped holding for at
// least one newer avatar checked live on 2026-09-28, which has its own
// top-level avatar id (resolvable via GET /v3/avatars/{id}, HeyGenAvatar
// below) that does NOT resolve as a look id here. Callers that only have a
// legacy Avatar.heygenAvatarId, with no way to know in advance which kind
// of id it is, should fall back to getHeyGenAvatar() if this 404s — see
// syncAvatarFromHeyGen in lib/heygen/sync.ts. status is documented as
// present only for private/custom avatars, which is what every YouMimic
// client avatar is.
export interface HeyGenAvatarLook {
  id: string;
  name: string;
  avatar_type: string;
  group_id: string | null;
  preview_image_url: string | null;
  preview_video_url: string | null;
  default_voice_id: string | null;
  status: "processing" | "pending_consent" | "failed" | "completed" | null;
  error: { code: string; message: string } | null;
}

// Matches GET /v3/avatars/{avatar_id} — the top-level "Avatar" resource
// (what HeyGen's v3 API calls a "group" elsewhere), distinct from one of
// its individual looks. Confirmed live: no nested list of the avatar's own
// looks is returned here (only a count), and there's no documented way to
// list them filtered by this id — GET /v3/avatars/looks?group_id=... does
// not return them either, confirmed live against a real avatar with
// looks_count: 2. So this is a fallback for avatar-level status/preview
// only, not a way to discover individual look ids.
export interface HeyGenAvatar {
  id: string;
  name: string;
  gender: string | null;
  looks_count: number;
  preview_image_url: string | null;
  default_voice_id: string | null;
  consent_status: string | null;
  status: "processing" | "pending_consent" | "failed" | "completed" | null;
}

// Matches GET /v3/videos/{video_id} — used both for Avatar Studio's manual
// status-refresh fallback and by the webhook handler (which re-fetches
// authoritative state rather than trusting webhook payload fields, per
// HeyGen's own guidance for failure events).
export interface HeyGenVideoStatus {
  video_id?: string;
  status: "pending" | "processing" | "completed" | "failed";
  video_url: string | null;
  // Only present when the job was created with `caption` set (see
  // createHeyGenStudioVideo) — a separate rendered file with subtitles
  // burned into the frame, distinct from video_url's plain version.
  // Confirmed live (2026-11-09): absent entirely (not null) on an
  // uncaptioned job, present alongside subtitle_url on a captioned one.
  // Whoever reads this field should prefer it over video_url whenever it's
  // set, or a captioned render silently shows the uncaptioned file instead.
  captioned_video_url?: string | null;
  // The downloadable .srt itself, same gating as captioned_video_url.
  subtitle_url?: string | null;
  thumbnail_url: string | null;
  // Seconds, only meaningful once status is "completed" — confirmed via a
  // real API response that this endpoint returns duration but no
  // credit/cost figure (see lib/heygen/pricing.ts for how cost is derived
  // from this instead).
  duration: number | null;
  error: { code?: string; message?: string } | null;
  // Unix seconds — confirmed via a real "completed" API response
  // (alongside a matching created_at). This is when the render actually
  // finished on HeyGen's side, not when our own code happened to notice —
  // use this for GeneratedVideo.completedAt rather than "now", otherwise a
  // video reconciled late (a missed webhook, the daily sweep, a page-load
  // refresh long after the fact) shows a "finished" time hours after it
  // actually finished. Optional since this hasn't been confirmed present on
  // a "failed" response.
  completed_at?: number;
}

export class HeyGenApiError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "HeyGenApiError";
  }
}

function heygenApiKey(): string {
  const apiKey = process.env.HEYGEN_API_KEY;
  if (!apiKey || apiKey === "...") {
    throw new HeyGenApiError("HEYGEN_API_KEY is not configured");
  }
  return apiKey;
}

// 8s timeout on every call — several of these run from page render paths
// (see app/(dashboard)/dashboard/avatars/page.tsx), so a slow/hanging
// HeyGen request must never be allowed to stall a page indefinitely.
async function heygenFetchRaw<T>(path: string, init?: RequestInit, timeoutMs = 8000): Promise<T> {
  const apiKey = heygenApiKey();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${HEYGEN_API_BASE}${path}`, {
      ...init,
      headers: { "x-api-key": apiKey, "Content-Type": "application/json", ...init?.headers },
      signal: controller.signal,
    });

    const json = await res.json().catch(() => null);

    if (!res.ok) {
      const message = json?.error?.message ?? `Video service returned ${res.status}`;
      throw new HeyGenApiError(message, json?.error?.code, res.status);
    }

    return json as T;
  } catch (err) {
    if (err instanceof HeyGenApiError) throw err;
    const message = err instanceof Error ? err.message : "Unknown error";
    throw new HeyGenApiError(`Video service request failed: ${message}`);
  } finally {
    clearTimeout(timeout);
  }
}

async function heygenFetch<T>(path: string, init?: RequestInit, timeoutMs?: number): Promise<T> {
  const json = await heygenFetchRaw<{ data?: T } | null>(path, init, timeoutMs);
  return (json?.data ?? json) as T;
}

// What HeyGen actually charged, from its request log (GET /v3/requests,
// checked live 2026-12-05). start_time and end_time (Unix seconds, at most 90
// days apart) are required. Each write call has a job ({ id, type }) and a
// charge ({ amount, amount_usd, unit, refunded }). The job id is the
// video_id for Avatar IV/V/6 videos and "<video_id>-general" for Avatar III
// and studio jobs; HyperFrames renders use the render id. On this account's
// dollar wallet, amount is in dollars (amount_usd is the same, rounded to
// cents), so amount is used whenever amount_usd says the charge is in
// dollars. A refunded charge counts as nothing.
export type HeyGenJobCharge = { jobId: string; usd: number };

type HeyGenRequestLogPage = {
  data: { job: { id: string } | null; charge: { amount: number; amount_usd: number | null; refunded: boolean } | null }[];
  has_more: boolean;
  next_token: string | null;
};

export async function listHeyGenJobCharges(startTime: Date, endTime: Date): Promise<HeyGenJobCharge[]> {
  const charges: HeyGenJobCharge[] = [];
  let token: string | null = null;
  for (let page = 0; page < 50; page++) {
    const query = new URLSearchParams({
      start_time: String(Math.floor(startTime.getTime() / 1000)),
      end_time: String(Math.ceil(endTime.getTime() / 1000)),
      limit: "100",
      ...(token ? { token } : {}),
    });
    const res: HeyGenRequestLogPage = await heygenFetchRaw<HeyGenRequestLogPage>(`/v3/requests?${query}`, undefined, 15000);
    for (const row of res.data) {
      if (!row.job?.id || !row.charge || row.charge.amount_usd === null) continue;
      charges.push({ jobId: row.job.id.replace(/-general$/, ""), usd: row.charge.refunded ? 0 : row.charge.amount });
    }
    if (!res.has_more || !res.next_token) break;
    token = res.next_token;
  }
  return charges;
}

export async function getHeyGenAvatarLook(lookId: string): Promise<HeyGenAvatarLook> {
  return heygenFetch<HeyGenAvatarLook>(`/v3/avatars/looks/${encodeURIComponent(lookId)}`);
}

// POST /v3/avatars with type "prompt": a new look of the same person from a
// text description, starting from one of their existing looks (avatar_id).
// Checked with a fake avatar_id on 2026-12-20: `name` is required, and
// aspect_ratio must be one of auto, 16:9, 9:16, 1:1, 4:5, 5:4; an unknown
// avatar_id is refused with 404 avatar_not_found, which costs nothing. An
// accepted request is charged straight away (1 credit, US$1.00, from our own
// request log on 2026-11-18). Async: poll GET /v3/avatars/looks/{id}. The
// Idempotency-Key makes a retried request return the same job instead of
// charging again. The docs give the new look under avatar_item; the other
// shapes are read too in case the response nests it differently.
export async function createHeyGenPromptLook(params: {
  referenceLookId: string;
  name: string;
  prompt: string;
  aspectRatio: "16:9" | "9:16";
  idempotencyKey: string;
  // Up to 3 public image URLs that guide the look (`reference_images`).
  referenceImageUrls?: string[];
}): Promise<{ lookId: string }> {
  const data = await heygenFetch<{
    avatar_item?: { id?: string };
    looks?: { id?: string }[];
    id?: string;
    look_id?: string;
  }>(
    "/v3/avatars",
    {
      method: "POST",
      headers: { "Idempotency-Key": params.idempotencyKey },
      body: JSON.stringify({
        type: "prompt",
        name: params.name,
        avatar_id: params.referenceLookId,
        prompt: params.prompt,
        aspect_ratio: params.aspectRatio,
        ...(params.referenceImageUrls?.length
          ? { reference_images: params.referenceImageUrls.map((url) => ({ type: "url", url })) }
          : {}),
      }),
    },
    30000,
  );
  const lookId = data?.avatar_item?.id ?? data?.looks?.[0]?.id ?? data?.look_id ?? data?.id;
  if (!lookId) throw new HeyGenApiError("The video service didn't return the new look's id.");
  return { lookId };
}

// DELETE /v3/avatars/looks/{look_id}. The route exists (a fake id returned
// 404 resource_not_found "Avatar look not found" on 2026-12-20). Only used
// for the client's own AI looks; a look that's already gone counts as done.
export async function deleteHeyGenLook(lookId: string): Promise<void> {
  try {
    await heygenFetch<unknown>(`/v3/avatars/looks/${encodeURIComponent(lookId)}`, { method: "DELETE" });
  } catch (err) {
    if (err instanceof HeyGenApiError && err.status === 404) return;
    throw err;
  }
}

export async function getHeyGenAvatar(avatarId: string): Promise<HeyGenAvatar> {
  return heygenFetch<HeyGenAvatar>(`/v3/avatars/${encodeURIComponent(avatarId)}`);
}

export async function getHeyGenVideoStatus(videoId: string): Promise<HeyGenVideoStatus> {
  return heygenFetch<HeyGenVideoStatus>(`/v3/videos/${encodeURIComponent(videoId)}`);
}

// POST /v3/videos — confirmed against the real API via safe validation
// probes (deliberately invalid bodies that error before ever reaching
// generation, so nothing was created and no credits were spent): requires
// type: "avatar", avatar_id, script, and voice_id (an audio_url/
// audio_asset_id pair is the alternative HeyGen supports, unused here since
// Avatar Studio v1 is script-only). Returns a video_id synchronously —
// HeyGen has no separate "queued" state, the job starts processing
// immediately.
// The app's own engine values (lowercase versions of the VideoEngine enum).
// Avatar III/IV/V are also HeyGen's names; Avatar 6 is sent to HeyGen as
// "heygen-avatar-6" / "heygen-avatar-6-turbo" (see heygenEngineType).
export type HeyGenEngine = "avatar_iii" | "avatar_iv" | "avatar_v" | "avatar_6" | "avatar_6_turbo";

export function isAvatar6(engine: HeyGenEngine): boolean {
  return engine === "avatar_6" || engine === "avatar_6_turbo";
}

// The engine.type HeyGen expects.
export function heygenEngineType(engine: HeyGenEngine): string {
  if (engine === "avatar_6") return "heygen-avatar-6";
  if (engine === "avatar_6_turbo") return "heygen-avatar-6-turbo";
  return engine;
}

// Avatar 6 only renders at 1080p or 2K (checked live 2026-12-05: 720p and
// 4K are rejected with "Avatar 6 supports 1080p or 2k resolution"), and only
// 1080p in a studio (project) video. Anything else is sent as 1080p, so a
// stale setting can't make HeyGen reject the job.
function resolutionFor(engine: HeyGenEngine, resolution: string | undefined, studio: boolean): string | undefined {
  if (!isAvatar6(engine)) return resolution;
  if (!studio && resolution === "2k") return resolution;
  return "1080p";
}

function withResolution(resolution: string | undefined) {
  return resolution ? { resolution } : {};
}

export type HeyGenWatermarkPosition = "top_left" | "top_right" | "bottom_left" | "bottom_right";

export async function createHeyGenVideo(params: {
  avatarId: string;
  script: string;
  voiceId: string;
  engine: HeyGenEngine;
  callbackUrl?: string;
  title?: string;
  aspectRatio?: string;
  resolution?: string;
  // Confirmed live (2026-11-16) to actually change the rendered accent, not
  // just accepted-but-ignored metadata like background.color was — an A/B
  // test against the same avatar/voice/script with and without this set
  // produced audibly different results. "en-AU" confirmed as a real,
  // supported locale via GET /v3/videos/voice-capabilities.
  voiceLocale?: string;
}): Promise<{ video_id: string }> {
  return heygenFetch<{ video_id: string }>("/v3/videos", {
    method: "POST",
    body: JSON.stringify({
      type: "avatar",
      avatar_id: params.avatarId,
      script: params.script,
      voice_id: params.voiceId,
      // HeyGen expects "engine" as a discriminated object, not a plain
      // string — confirmed against the real API: a bare string produces
      // "Input should be a valid dictionary or object to extract fields
      // from", and an empty object confirms "type" as the discriminator
      // field ("Unable to extract tag using discriminator 'type'").
      engine: { type: heygenEngineType(params.engine) },
      ...(params.callbackUrl ? { callback_url: params.callbackUrl } : {}),
      ...(params.title ? { title: params.title } : {}),
      ...(params.aspectRatio ? { aspect_ratio: params.aspectRatio } : {}),
      ...withResolution(resolutionFor(params.engine, params.resolution, false)),
      ...(params.voiceLocale ? { voice_settings: { locale: params.voiceLocale } } : {}),
      caption: SUBTITLES_ONLY,
    }),
  });
}

// Every video asks for its subtitle file (.srt, returned as subtitle_url).
// Without a style nothing is burned into the picture and no captioned copy is
// made: verified with a real render on 2026-12-04 (Neil L03, subtitle_url
// returned, no captioned_video_url, plain frame clean), and the studio shape
// passed validation the same day. Without any caption field, HeyGen returns
// no subtitle file at all, despite its docs.
const SUBTITLES_ONLY = { file_format: "srt" } as const;

// A short transparent clip of one look, for its cut-out preview. Verified
// live (2026-11-26, Neil L04 digital twin and a photo-avatar look): type
// "avatar" with output_format "webm" returns a VP9 WebM with an alpha
// channel at 720p, about 1 s for a two-word script. The provider rejects it
// for looks not trained for background removal ("does not support webm
// output ... trained with matting"), which is reported as such. No
// callback: the cut-out cron polls these, since they aren't videos the
// webhook route knows about.
export async function createHeyGenTransparentClip(params: {
  avatarId: string;
  voiceId: string;
  title?: string;
}): Promise<{ video_id: string }> {
  return heygenFetch<{ video_id: string }>(
    "/v3/videos",
    {
      method: "POST",
      body: JSON.stringify({
        type: "avatar",
        avatar_id: params.avatarId,
        script: "Hello there.",
        voice_id: params.voiceId,
        engine: { type: "avatar_iii" },
        output_format: "webm",
        ...(params.title ? { title: params.title } : {}),
      }),
    },
    20000,
  );
}

// One scene of a studio job. Confirmed live (2026-09-26), all with
// deliberately fake ids/URLs per the safe-probing convention:
//  - avatar: same as before. motionPrompt is schema-valid only on the
//    Avatar V engine (rejected on III/IV) — not yet exercised on a real
//    avatar. This type only implements background.color (confirmed live,
//    2026-11-02/09, to be schema-valid but visually ineffective on every
//    avatar type in this app's fleet — see SUPPORTED_BACKGROUND_AVATAR_TYPES
//    in lib/projects/rules.ts). The provider's background also supports
//    "image"/"video" types — corrects an earlier wrong note here that
//    "image" was rejected; it wasn't, the nested shape just needed to be
//    background.source (not background.image.source) — confirmed live
//    (2026-11-10), schema-valid, not yet implemented or visually verified.
//    There's also a sibling input.remove_background: true flag, confirmed
//    schema-valid live (2026-11-10) but not yet implemented — HeyGen's docs
//    say it needs a look "trained with matting" for a video (digital_twin)
//    avatar or it 400s; photo_avatar looks are supported without that.
//  - image: a hosted image URL, shown either for a fixed duration (silent)
//    or for as long as its narration takes (voiceId + script). Exactly one
//    of durationSeconds or script should be set.
//  - video: a hosted clip URL. With a script, playback.mode is set to fit
//    the clip to the narration's length — the provider rejects
//    playback.mode without a voiceover, confirmed live ("requires a
//    video-scene voiceover... because the voiceover defines the target
//    scene duration"). Without a script, playback is omitted entirely and
//    the clip plays at its own natural length — also confirmed live, but
//    unlike avatar/voice ids, neither URL is checked until the provider
//    actually downloads it, so a bad link only ever shows up as a failed
//    render, not an upfront rejection.
export type HeyGenStudioScene =
  | {
      kind: "avatar";
      avatarId: string;
      script: string;
      voiceId: string;
      backgroundColor?: string | null;
      motionPrompt?: string | null;
      // See createHeyGenVideo's voiceLocale comment — same confirmed-live
      // behaviour, same field, just on a studio scene instead of a single
      // video.
      voiceLocale?: string | null;
      // A photo/video shown behind the avatar. Sent with remove_background:
      // true, which cuts the avatar out of its own filmed backdrop (without
      // it the backdrop hides any background). Verified with real renders
      // on 2026-11-26 (Neil L04 + photo, Neil L03 + video): the clip is
      // scaled to cover, muted and looped. Needs a look trained with
      // matting; otherwise the provider rejects the job with a 400 ("does
      // not support background removal").
      background?: { kind: "image" | "video"; url: string } | null;
    }
  | {
      kind: "image";
      mediaUrl: string;
      durationSeconds?: number | null;
      script?: string | null;
      voiceId?: string | null;
    }
  | {
      kind: "video";
      mediaUrl: string;
      script?: string | null;
      voiceId?: string | null;
    };

function toStudioScene(scene: HeyGenStudioScene, engine: HeyGenEngine) {
  if (scene.kind === "avatar") {
    return {
      type: "avatar_video",
      input: {
        type: "avatar",
        avatar_id: scene.avatarId,
        script: scene.script,
        voice_id: scene.voiceId,
        engine: { type: heygenEngineType(engine) },
        ...(scene.background
          ? { remove_background: true, background: { type: scene.background.kind, source: { type: "url", url: scene.background.url } } }
          : scene.backgroundColor
            ? { background: { type: "color", color: scene.backgroundColor } }
            : {}),
        ...(scene.motionPrompt ? { motion_prompt: scene.motionPrompt } : {}),
        ...(scene.voiceLocale ? { voice_settings: { locale: scene.voiceLocale } } : {}),
      },
    };
  }
  if (scene.kind === "image") {
    return {
      type: "image",
      source: { type: "url", url: scene.mediaUrl },
      ...(scene.script
        ? { script: scene.script, voice_id: scene.voiceId }
        : { duration: scene.durationSeconds ?? 5 }),
    };
  }
  return {
    type: "video",
    source: { type: "url", url: scene.mediaUrl },
    ...(scene.script
      ? { script: scene.script, voice_id: scene.voiceId, playback: { mode: "fit_to_scene" } }
      : {}),
  };
}

// POST /v3/videos with type "studio" — one job that renders an ordered list of
// scenes into a single video. Confirmed against the live API with a
// deliberately fake avatar id: the request shape passes validation and only
// fails at the avatar lookup ("failed at scene index 0"), so nothing was
// created. The provider returns one video_id for the whole video and no
// per-scene status, so scenes cannot be rendered or retried individually.
// Aspect ratio, resolution and engine are global to the job.
export async function createHeyGenStudioVideo(params: {
  scenes: HeyGenStudioScene[];
  engine: HeyGenEngine;
  callbackUrl?: string;
  title?: string;
  aspectRatio?: string;
  resolution?: string;
  // Burns subtitles into the finished video and also returns a downloadable
  // .srt via the completed video's subtitle_url — confirmed live as a
  // top-level, schema-valid field on a studio job.
  captions?: boolean;
  // A hosted image URL applied as a watermark. Confirmed live (2026-10-27):
  // `watermark.image` needs a discriminated `{ type: "url", url }` shape
  // (a bare URL string errors with "Unable to extract tag using
  // discriminator 'type'"), and the field is gated per-workspace — it was
  // rejected with "Custom watermark is not enabled for this workspace"
  // until HeyGen support turned it on for this account. Scale/opacity are
  // fixed defaults for now; no UI exposes them yet.
  watermarkUrl?: string;
  watermarkPosition?: HeyGenWatermarkPosition;
}): Promise<{ video_id: string }> {
  return heygenFetch<{ video_id: string }>(
    "/v3/videos",
    {
      method: "POST",
      body: JSON.stringify({
        type: "studio",
        scenes: params.scenes.map((scene) => toStudioScene(scene, params.engine)),
        ...(params.callbackUrl ? { callback_url: params.callbackUrl } : {}),
        ...(params.title ? { title: params.title } : {}),
        ...(params.aspectRatio ? { aspect_ratio: params.aspectRatio } : {}),
        ...withResolution(resolutionFor(params.engine, params.resolution, true)),
        // Burned-in captions only when asked for; the .srt either way.
        caption: params.captions ? { file_format: "srt", style: "default" } : SUBTITLES_ONLY,
        ...(params.watermarkUrl
          ? {
              watermark: {
                image: { type: "url", url: params.watermarkUrl },
                scale: 1,
                opacity: 1,
                placement: { position: params.watermarkPosition ?? "bottom_right" },
              },
            }
          : {}),
      }),
    },
    20000,
  );
}

// GET /v3/voices — per HeyGen's docs (not yet exercised against the live
// API). Cursor-paginated; preview_audio_url can be null.
export interface HeyGenVoice {
  voice_id: string;
  name: string;
  language: string | null;
  gender: string | null;
  preview_audio_url: string | null;
  // Whether a `<break time="1s"/>` tag in the script is honoured for this
  // voice — per the provider's docs, the only script markup it supports.
  // Defaults to false if the provider omits it, so pause support is never
  // assumed without confirmation.
  support_pause?: boolean;
  type?: string;
}

export async function listHeyGenVoices(params: {
  language?: string;
  gender?: string;
  limit?: number;
  token?: string;
}): Promise<{ voices: HeyGenVoice[]; hasMore: boolean; nextToken: string | null }> {
  const query = new URLSearchParams();
  if (params.language) query.set("language", params.language);
  if (params.gender) query.set("gender", params.gender);
  query.set("limit", String(params.limit ?? 50));
  if (params.token) query.set("token", params.token);

  const raw = await heygenFetchRaw<{
    data?: HeyGenVoice[];
    has_more?: boolean;
    next_token?: string | null;
  } | null>(`/v3/voices?${query.toString()}`);

  return {
    voices: raw?.data ?? [],
    hasMore: raw?.has_more ?? false,
    nextToken: raw?.next_token ?? null,
  };
}

// DELETE /v3/videos/{video_id} — not listed on HeyGen's docs site (which
// 404s on the reference page), but confirmed live: a too-short id 400s with
// "Video ID must be at least 32 characters" and a well-formed-but-unknown
// id 404s with "video_not_found", so the route is real and does an actual
// existence check rather than silently no-op'ing. Callers should treat a
// video_not_found 404 as an acceptable outcome (already gone on HeyGen's
// side), not a failure.
export async function deleteHeyGenVideo(videoId: string): Promise<void> {
  await heygenFetch<unknown>(`/v3/videos/${encodeURIComponent(videoId)}`, {
    method: "DELETE",
  });
}

// HyperFrames: an HTML/CSS composition rendered to MP4 on the provider's
// side. Used for avatar on slides (lib/projects/overlay/), where the avatar
// sits in a corner over each slide, which studio scenes can't do (they are
// whole-frame only). Fields per the 2026-11-30 docs and a real render that
// day: project as a zip URL with index.html at its root, 202 + render_id,
// then GET until "completed" (video_url, thumbnail_url and duration) or
// "failed" (failure_message). The returned URLs are short-lived, so the
// caller copies the file to its own storage straight away.
export type HyperFramesAspectRatio = "16:9" | "9:16" | "1:1" | "4:5";

export async function createHyperFramesRender(params: {
  projectUrl: string;
  aspectRatio: HyperFramesAspectRatio;
  resolution: "1080p" | "4k";
  title?: string;
}): Promise<{ render_id: string }> {
  return heygenFetch<{ render_id: string }>(
    "/v3/hyperframes/renders",
    {
      method: "POST",
      body: JSON.stringify({
        project: { type: "url", url: params.projectUrl },
        aspect_ratio: params.aspectRatio,
        resolution: params.resolution,
        format: "mp4",
        quality: "standard",
        fps: 30,
        ...(params.title ? { title: params.title.slice(0, 500) } : {}),
      }),
    },
    30000,
  );
}

export interface HyperFramesRender {
  status: "queued" | "rendering" | "completed" | "failed" | string;
  video_url?: string | null;
  thumbnail_url?: string | null;
  duration?: number | null;
  failure_message?: string | null;
}

export async function getHyperFramesRender(renderId: string): Promise<HyperFramesRender> {
  return heygenFetch<HyperFramesRender>(`/v3/hyperframes/renders/${encodeURIComponent(renderId)}`);
}
