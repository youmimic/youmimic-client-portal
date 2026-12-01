import { z } from "zod";
import { VIDEO_ASPECT_RATIOS, VIDEO_ENGINES, VIDEO_RESOLUTIONS, WATERMARK_POSITIONS } from "@/lib/validations/video";
import { backgroundAdjustSchema } from "@/lib/backgrounds/adjust";
import {
  HEX_COLOR,
  MAX_MEDIA_DURATION,
  MAX_SCENES,
  MIN_MEDIA_DURATION,
  MOTION_PROMPT_MAX,
  PROJECT_TITLE_MAX,
  SCENE_KINDS,
  SCENE_SCRIPT_MAX,
  SCENE_TITLE_MAX,
} from "@/lib/projects/rules";

const MEDIA_URL_MAX = 2000;

const id = z.string().trim().min(1).max(60);
const nullableId = id.nullable();

// Every mutating request carries the version the client last saw, so a save
// from a stale tab is rejected instead of overwriting newer edits.
const expectedVersion = z.number().int().positive();

export const AVATAR_OVERLAY_SIZES = ["small", "medium", "large"] as const;
export const AVATAR_OVERLAY_POSITIONS = [
  "top_left",
  "top_center",
  "top_right",
  "center_left",
  "center",
  "center_right",
  "bottom_left",
  "bottom_center",
  "bottom_right",
] as const;
// Scene fields travel in the editor's own (uppercase) form, like a scene's kind.
export const SCENE_AVATAR_DISPLAYS = ["BUBBLE", "HIDDEN", "FULL_SCREEN"] as const;
const SCENE_AVATAR_POSITIONS = AVATAR_OVERLAY_POSITIONS.map((p) => p.toUpperCase()) as Uppercase<(typeof AVATAR_OVERLAY_POSITIONS)[number]>[];
const SCENE_AVATAR_SIZES = AVATAR_OVERLAY_SIZES.map((s) => s.toUpperCase()) as Uppercase<(typeof AVATAR_OVERLAY_SIZES)[number]>[];

export const createProjectSchema = z.object({
  title: z.string().trim().max(PROJECT_TITLE_MAX).optional(),
  avatarId: id.optional(),
});

export const updateProjectSchema = z
  .object({
    expectedVersion,
    title: z.string().trim().max(PROJECT_TITLE_MAX).optional(),
    aspectRatio: z.enum(VIDEO_ASPECT_RATIOS).optional(),
    resolution: z.enum(VIDEO_RESOLUTIONS).nullable().optional(),
    engine: z.enum(VIDEO_ENGINES).optional(),
    defaultAvatarId: nullableId.optional(),
    defaultAvatarLookId: nullableId.optional(),
    defaultVoiceId: nullableId.optional(),
    defaultVoiceName: z.string().trim().max(200).nullable().optional(),
    captionsEnabled: z.boolean().optional(),
    watermarkUrl: z.string().trim().max(MEDIA_URL_MAX).nullable().optional(),
    watermarkPosition: z.enum(WATERMARK_POSITIONS).optional(),
    // Avatar on slides (lib/projects/overlay/).
    avatarOverlay: z.boolean().optional(),
    avatarOverlayPosition: z.enum(AVATAR_OVERLAY_POSITIONS).optional(),
    avatarOverlaySize: z.enum(AVATAR_OVERLAY_SIZES).optional(),
  })
  .strict();

export const updateSceneSchema = z
  .object({
    expectedVersion,
    title: z.string().trim().max(SCENE_TITLE_MAX).optional(),
    // Not trimmed: people type spaces and newlines while writing. The limit is
    // generous so autosave never rejects a draft that is merely too long;
    // readiness reports the real limit.
    script: z.string().max(SCENE_SCRIPT_MAX * 2).optional(),
    avatarId: nullableId.optional(),
    avatarLookId: nullableId.optional(),
    voiceId: nullableId.optional(),
    voiceName: z.string().trim().max(200).nullable().optional(),
    backgroundColor: z.string().regex(HEX_COLOR, "Use a hex colour like #1f2937").nullable().optional(),
    kind: z.enum(SCENE_KINDS).optional(),
    // Not validated as a URL here on purpose: a scene is often saved
    // mid-typing, before the link is complete. Real validation (a resolvable
    // http/https link) happens in the readiness check, the same way an empty
    // script is allowed to autosave but blocks generation.
    mediaUrl: z.string().trim().max(MEDIA_URL_MAX).nullable().optional(),
    mediaDurationSeconds: z.number().min(MIN_MEDIA_DURATION).max(MAX_MEDIA_DURATION).nullable().optional(),
    motionPrompt: z.string().trim().max(MOTION_PROMPT_MAX).nullable().optional(),
    // Ownership is checked in updateScene; null clears the slide.
    slideImageId: nullableId.optional(),
    // Ownership is checked in updateScene; null returns to the look's own backdrop.
    backgroundMediaId: nullableId.optional(),
    // Photo adjustments for that background; null clears them.
    backgroundAdjust: backgroundAdjustSchema.nullable().optional(),
    // Avatar on slides: this slide's avatar; null position/size use the project's.
    avatarDisplay: z.enum(SCENE_AVATAR_DISPLAYS).optional(),
    avatarPosition: z.enum(SCENE_AVATAR_POSITIONS).nullable().optional(),
    avatarSize: z.enum(SCENE_AVATAR_SIZES).nullable().optional(),
  })
  .strict();

export const addSceneSchema = z.object({
  expectedVersion,
  afterSceneId: id.optional(),
});

export const sceneActionSchema = z.object({ expectedVersion });

export const reorderScenesSchema = z.object({
  expectedVersion,
  orderedSceneIds: z.array(id).min(1).max(50),
});

export const deleteScenesSchema = z
  .object({
    expectedVersion,
    sceneIds: z.array(id).min(1).max(MAX_SCENES),
  })
  .strict();

// Bulk "show as Avatar / Slide + narration". Only these two presentations
// are offered in bulk; image and video links stay a per-scene choice.
export const setScenesPresentationSchema = z
  .object({
    expectedVersion,
    sceneIds: z.array(id).min(1).max(MAX_SCENES),
    kind: z.enum(["AVATAR", "SLIDE"]),
  })
  .strict();

export const generateProjectSchema = z.object({ expectedVersion });

export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type UpdateSceneInput = z.infer<typeof updateSceneSchema>;
