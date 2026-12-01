import { createHash } from "node:crypto";
import type { ProjectDefaults, SceneData } from "@/lib/projects/rules";
import { resolveScene } from "@/lib/projects/rules";

// Fingerprint of everything that changes what a rendered video looks or
// sounds like. Stored when a render is requested; if the current fingerprint
// differs later, the finished video is out of date.
// Scene titles are left out on purpose: renaming a scene doesn't change the
// video.
export function projectContentHash(
  project: ProjectDefaults & {
    aspectRatio: string;
    resolution: string | null;
    engine: string;
    captionsEnabled: boolean;
    watermarkUrl?: string | null;
    watermarkPosition?: string | null;
    avatarOverlay?: boolean;
    avatarOverlayPosition?: string | null;
    avatarOverlaySize?: string | null;
  },
  scenes: SceneData[],
): string {
  const ordered = [...scenes].sort((a, b) => a.orderIndex - b.orderIndex);
  const payload = {
    aspectRatio: project.aspectRatio,
    resolution: project.resolution,
    engine: project.engine,
    captionsEnabled: project.captionsEnabled,
    watermarkUrl: project.watermarkUrl ?? null,
    // Position only matters when a watermark is actually set — otherwise
    // flipping it back and forth with no watermark would mark the video
    // outdated for a setting that has no visible effect.
    watermarkPosition: project.watermarkUrl ? (project.watermarkPosition ?? null) : null,
    // Avatar on slides: undefined (dropped from the JSON) while off, so
    // existing projects keep the same hash.
    avatarOverlay: project.avatarOverlay
      ? { position: project.avatarOverlayPosition ?? null, size: project.avatarOverlaySize ?? null }
      : undefined,
    scenes: ordered.map((scene) => {
      const r = resolveScene(scene, project);
      return {
        kind: scene.kind,
        script: scene.script.trim(),
        avatarId: r.avatarId,
        avatarLookId: r.avatarLookId,
        voiceId: r.voiceId,
        backgroundColor: scene.backgroundColor,
        mediaUrl: scene.mediaUrl,
        mediaDurationSeconds: scene.mediaDurationSeconds,
        motionPrompt: scene.motionPrompt,
        // Only part of the picture when the scene actually shows the slide.
        // Undefined (dropped from the JSON) otherwise, so existing projects
        // keep the same hash and aren't marked outdated by this change.
        slideImageId: scene.kind === "SLIDE" ? scene.slideImageId : undefined,
        // Same rule for a custom avatar background: undefined unless set on
        // an avatar scene, so existing projects keep their hash.
        backgroundMediaId: scene.kind === "AVATAR" && scene.backgroundMediaId ? scene.backgroundMediaId : undefined,
        backgroundAdjust: scene.kind === "AVATAR" && scene.backgroundMediaId && scene.backgroundAdjust ? scene.backgroundAdjust : undefined,
        // A slide's own avatar placement, only while avatar on slides is on.
        slideAvatar:
          project.avatarOverlay && scene.kind === "SLIDE"
            ? { display: scene.avatarDisplay ?? "BUBBLE", position: scene.avatarPosition ?? null, size: scene.avatarSize ?? null }
            : undefined,
      };
    }),
  };
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
