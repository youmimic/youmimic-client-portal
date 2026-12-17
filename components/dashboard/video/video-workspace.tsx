"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { ChevronDown, Clock, Loader2, Play, RotateCcw, Trash2, TriangleAlert, UserCircle2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InsertPauseButton } from "@/components/dashboard/video/insert-pause-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EnginePicker } from "@/components/dashboard/engine-picker";
import { VoicePicker, type SelectedVoice } from "@/components/dashboard/video/voice-picker";
import { BackgroundPicker } from "@/components/dashboard/background-picker";
import type { BackgroundMediaRef } from "@/lib/projects/rules";
import type { BackgroundAdjust } from "@/lib/backgrounds/adjust";
import type { HeyGenEngine } from "@/lib/heygen";
import { VIDEO_ASPECT_RATIOS, VIDEO_RESOLUTIONS, resolutionAllowed } from "@/lib/validations/video";
import {
  ASPECT_RATIO_BEST_FOR,
  ASPECT_RATIO_LABEL,
  RESOLUTION_HINT,
  avatarVoiceShortcuts,
  ENGINE_LABEL,
  estimateGeneration,
  formatCents,
  formatDateTime,
  formatDuration,
  wordCount,
  type VideoEngineValue,
} from "@/lib/video-display";
import { cn } from "@/lib/utils";

const SCRIPT_MAX = 5000;
const TITLE_MAX = 120;

export type AvatarLookOption = {
  id: string;
  name: string;
  status: string;
  previewUrl: string | null;
  videoUrl: string | null;
  // AvatarLook.backgroundRemoval; a custom background is only offered for
  // SUPPORTED looks. Optional so callers without it simply offer none.
  backgroundRemoval?: string;
  // Cut-out preview of this look (transparent PNG), if one has been made.
  cutoutUrl?: string | null;
};

// Every avatar on the account (not just this one) — lets narration borrow
// another avatar's own voice (e.g. a photo avatar narrated in a digital
// twin's voice). See lib/video-display.ts's avatarVoiceShortcuts.
export type OtherAvatarOption = {
  id: string;
  name: string;
  // A shared-library avatar (Avatar.isPublic), listed apart from the
  // person's own in the voice picker.
  isPublic?: boolean;
  looks: { name: string; defaultVoiceId: string | null }[];
};

// Values a workspace can start with, used by Duplicate (?from=<videoId>).
export type WorkspaceInitialValues = {
  title: string;
  script: string;
  lookId: string | null;
  engine: HeyGenEngine;
  aspectRatio: string;
  resolution: string | null;
  voice: SelectedVoice;
};

type Draft = {
  title: string;
  script: string;
  lookId: string | null;
  engine: HeyGenEngine;
  aspectRatio: string;
  resolution: string | null;
  voice: SelectedVoice;
  savedAt: number;
};

type SubmitError =
  | { kind: "over_limit"; message: string }
  | { kind: "no_subscription"; message: string }
  | { kind: "field"; message: string }
  | { kind: "service"; message: string }
  | { kind: "network"; message: string };

const draftKey = (avatarId: string) => `youmimic:video-draft:${avatarId}`;

function readDraft(avatarId: string): Draft | null {
  try {
    const raw = window.localStorage.getItem(draftKey(avatarId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Draft;
    return typeof parsed.script === "string" ? parsed : null;
  } catch {
    return null;
  }
}

function writeDraft(avatarId: string, draft: Draft | null) {
  try {
    if (draft) window.localStorage.setItem(draftKey(avatarId), JSON.stringify(draft));
    else window.localStorage.removeItem(draftKey(avatarId));
  } catch {
    // Storage can be blocked (private windows). Drafts are a convenience only.
  }
}

function LookThumbnail({ previewUrl, name }: { previewUrl: string | null; name: string }) {
  if (previewUrl) {
    return (
      <div className="relative aspect-square w-full overflow-hidden rounded-md bg-muted">
        <Image src={previewUrl} alt={name} fill unoptimized className="object-cover" sizes="120px" />
      </div>
    );
  }
  return (
    <div className="flex aspect-square w-full items-center justify-center rounded-md bg-muted">
      <UserCircle2 className="h-8 w-8 text-muted-foreground/30" aria-hidden="true" />
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  columns = 4,
}: {
  label: string;
  value: T | null;
  // hint: a short second line (e.g. the ratio); detail: what it's good for.
  options: { value: T; label: string; hint?: string; detail?: string; icon?: React.ReactNode }[];
  onChange: (v: T) => void;
  columns?: 2 | 3 | 4;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium" id={`seg-${label}`}>
        {label}
      </p>
      <div
        role="group"
        aria-labelledby={`seg-${label}`}
        className={cn("grid gap-2", columns === 2 ? "grid-cols-2" : columns === 3 ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4")}
      >
        {options.map((opt) => {
          const selected = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(opt.value)}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-md border p-2.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                selected ? "border-primary ring-2 ring-primary" : "border-border hover:border-primary/50",
              )}
            >
              {opt.icon}
              <span className="text-xs font-medium">{opt.label}</span>
              {opt.hint && <span className="text-[11px] text-muted-foreground">{opt.hint}</span>}
              {opt.detail && <span className="text-[11px] leading-snug text-muted-foreground">{opt.detail}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function RatioShape({ ratio }: { ratio: string }) {
  const [w, h] = ratio.split(":").map(Number);
  const scale = 22 / Math.max(w, h);
  return (
    <span
      aria-hidden="true"
      className="block rounded-[3px] border-2 border-current text-muted-foreground"
      style={{ width: `${w * scale + 4}px`, height: `${h * scale + 4}px` }}
    />
  );
}

export function VideoWorkspace({
  avatarId,
  avatarName,
  looks,
  otherAvatars = [],
  initial,
  defaults,
  resetFrom,
  canViewCost,
  userId,
  stockBackgrounds = false,
  standaloneLook = null,
}: {
  avatarId: string;
  avatarName: string;
  looks: AvatarLookOption[];
  // Every avatar on the account, for "same voice as X" narration shortcuts.
  // Optional since the admin "Test avatar" action doesn't have this list —
  // shortcuts just don't show there.
  otherAvatars?: OtherAvatarOption[];
  // Partial, not the full type: every field below already falls back to its
  // own default via `initial?.field ?? default`, so a caller (e.g. the
  // admin "Test avatar" action, which only has a script to seed) can pass
  // just the fields it actually has.
  initial?: Partial<WorkspaceInitialValues>;
  // The quality and resolution of this user's most recent video
  // (lib/videos/last-used-settings.ts), used when nothing more specific
  // (a duplicated video or a restored draft) sets them.
  defaults?: { engine: HeyGenEngine; resolution: string | null };
  // Shown when the form was prefilled from an earlier video.
  resetFrom?: string;
  canViewCost: boolean;
  // The signed-in user, naming their upload folder for background photos and
  // videos. Without it (the admin "Test avatar" action) no background option.
  userId?: string;
  // Whether the free stock background library (Pixabay) is configured.
  stockBackgrounds?: boolean;
  // For an avatar without looks of its own (an admin's "Test avatar" copy,
  // or an old manual link): the background support and cut-out of the HeyGen
  // look it points at, so backgrounds can be tried there too.
  standaloneLook?: { backgroundRemoval: string; cutoutUrl: string | null } | null;
}) {
  const router = useRouter();
  const firstReadyLookId = looks.find((l) => l.status === "ready")?.id ?? null;
  const voiceShortcuts = useMemo(() => avatarVoiceShortcuts(otherAvatars), [otherAvatars]);

  const [title, setTitle] = useState(initial?.title ?? "");
  const [script, setScript] = useState(initial?.script ?? "");
  const [lookId, setLookId] = useState<string | null>(initial?.lookId ?? firstReadyLookId);
  // Defaults to Avatar III (the lower-cost option) rather than the provider's
  // own default of Avatar IV, matching lib/validations/video.ts.
  const startEngine: HeyGenEngine = defaults?.engine ?? "avatar_iii";
  const startResolution = defaults?.resolution ?? null;
  const [engine, setEngine] = useState<HeyGenEngine>(initial?.engine ?? startEngine);
  const [aspectRatio, setAspectRatio] = useState<string>(initial?.aspectRatio ?? "16:9");
  const [resolution, setResolution] = useState<string | null>(
    initial?.engine ? (initial.resolution ?? null) : (initial?.resolution ?? startResolution),
  );
  const [voice, setVoice] = useState<SelectedVoice>(initial?.voice ?? null);
  // Open when the starting quality or resolution isn't the plain default,
  // so a remembered higher-cost choice is visible rather than hidden.
  const [advancedOpen, setAdvancedOpen] = useState(
    Boolean(initial && (initial.resolution || (initial.engine && initial.engine !== "avatar_iii"))) ||
      (!initial?.engine && (startEngine !== "avatar_iii" || !!startResolution)),
  );

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<SubmitError | null>(null);
  const [touched, setTouched] = useState(false);
  const scriptRef = useRef<HTMLTextAreaElement | null>(null);
  const [lookPreviewOpen, setLookPreviewOpen] = useState(false);
  const [background, setBackground] = useState<BackgroundMediaRef | null>(null);
  const [backgroundAdjust, setBackgroundAdjust] = useState<BackgroundAdjust | null>(null);
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
  const [draftHandled, setDraftHandled] = useState(false);
  // Which draft the discard confirmation is about: the saved one waiting in
  // the restore banner, or what is currently in the form.
  const [discardTarget, setDiscardTarget] = useState<"saved" | "current" | null>(null);

  // An unsent draft saved by an earlier visit. Read through
  // useSyncExternalStore so the server render (no localStorage) and the first
  // client render agree. The user chooses to restore or discard it, and
  // autosave stays paused until they do so it can never overwrite it.
  const rawDraft = useSyncExternalStore(
    () => () => {},
    () => {
      try {
        return window.localStorage.getItem(draftKey(avatarId));
      } catch {
        return null;
      }
    },
    () => null,
  );
  const pendingDraft = useMemo<Draft | null>(() => {
    if (initial || draftHandled || !rawDraft) return null;
    const parsed = readDraft(avatarId);
    return parsed && parsed.script.trim() ? parsed : null;
  }, [rawDraft, initial, draftHandled, avatarId]);

  function restoreDraft() {
    if (!pendingDraft) return;
    const d = pendingDraft;
    setTitle(d.title ?? "");
    setScript(d.script);
    if (d.lookId && looks.some((l) => l.id === d.lookId && l.status === "ready")) setLookId(d.lookId);
    setEngine(d.engine ?? startEngine);
    setAspectRatio(d.aspectRatio ?? "16:9");
    setResolution(d.resolution ?? null);
    setVoice(d.voice ?? null);
    setDraftHandled(true);
  }

  // Autosave, debounced, and paused while a saved draft is waiting for a
  // restore-or-discard decision.
  useEffect(() => {
    if (pendingDraft) return;
    const timer = window.setTimeout(() => {
      if (!script.trim() && !title.trim()) {
        writeDraft(avatarId, null);
        setDraftSavedAt(null);
        return;
      }
      const savedAt = Date.now();
      writeDraft(avatarId, { title, script, lookId, engine, aspectRatio, resolution, voice, savedAt });
      setDraftSavedAt(savedAt);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [avatarId, pendingDraft, title, script, lookId, engine, aspectRatio, resolution, voice]);

  const discardDraft = useCallback(
    (target: "saved" | "current") => {
      writeDraft(avatarId, null);
      setDraftSavedAt(null);
      setDraftHandled(true);
      if (target === "current") {
        setTitle("");
        setScript("");
        setVoice(null);
        setEngine(startEngine);
        setResolution(startResolution);
        setTouched(false);
        setSubmitError(null);
      }
      setDiscardTarget(null);
    },
    [avatarId, startEngine, startResolution],
  );

  const estimate = useMemo(
    () => estimateGeneration(script, engine.toUpperCase() as VideoEngineValue, resolution),
    [script, engine, resolution],
  );
  const words = wordCount(script);

  const scriptError = touched && !script.trim() ? "Write a script so your avatar has something to say." : null;
  const lookError = looks.length > 0 && !lookId ? "Pick a ready look to continue." : null;
  const activeLook = looks.length > 0 ? looks.find((l) => l.id === lookId) : standaloneLook;
  const backgroundSupported = activeLook?.backgroundRemoval === "SUPPORTED";
  // A background chosen for one look stays set if the look changes; the
  // picker then explains, and generating waits until it is cleared.
  const backgroundBlocked = !!background && !backgroundSupported;
  const canSubmit =
    !submitting && script.trim().length > 0 && script.length <= SCRIPT_MAX && !lookError && !backgroundBlocked;

  async function submit() {
    setTouched(true);
    if (!canSubmit) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch(`/api/dashboard/avatars/${avatarId}/generate-video`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          script,
          engine,
          aspectRatio,
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(lookId ? { avatarLookId: lookId } : {}),
          ...(resolution ? { resolution } : {}),
          ...(voice ? { voiceId: voice.id, voiceName: voice.name } : {}),
          ...(background ? { backgroundMediaId: background.id } : {}),
          ...(background && backgroundAdjust ? { backgroundAdjust } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        generatedVideoId?: string;
      };

      if (res.status === 201 && json.generatedVideoId) {
        writeDraft(avatarId, null);
        router.push(`/dashboard/videos/${json.generatedVideoId}?new=1`);
        return;
      }

      const message = json.error ?? `Request failed (${res.status})`;
      if (res.status === 402 || json.code === "OVER_LIMIT") setSubmitError({ kind: "over_limit", message });
      else if (res.status === 403) setSubmitError({ kind: "no_subscription", message });
      else if (res.status === 422) setSubmitError({ kind: "field", message });
      else setSubmitError({ kind: "service", message });
      setSubmitting(false);
    } catch {
      setSubmitError({
        kind: "network",
        message: "We couldn't reach the server. Check your connection and try again.",
      });
      setSubmitting(false);
    }
  }

  const selectedLook = looks.find((l) => l.id === lookId) ?? null;

  return (
    <form
      className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="space-y-6">
        {resetFrom && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
            Started from an earlier video. Change anything you like, then generate a new one.
          </p>
        )}
        {pendingDraft && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted px-3 py-2 text-sm"
          >
            <span className="text-muted-foreground">
              You have an unsent draft from {formatDateTime(new Date(pendingDraft.savedAt).toISOString())}.
            </span>
            <span className="flex gap-2">
              <Button type="button" size="sm" onClick={restoreDraft}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Restore draft
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setDiscardTarget("saved")}>
                Discard
              </Button>
            </span>
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Script</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="video-title">Title (optional)</Label>
              <Input
                id="video-title"
                value={title}
                maxLength={TITLE_MAX}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={`e.g. Welcome message from ${avatarName}`}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="video-script">What should {avatarName} say?</Label>
                <InsertPauseButton
                  textareaRef={scriptRef}
                  value={script}
                  disabled={submitting}
                  onInsert={setScript}
                />
              </div>
              <Textarea
                id="video-script"
                ref={scriptRef}
                value={script}
                rows={9}
                maxLength={SCRIPT_MAX}
                onChange={(e) => setScript(e.target.value)}
                onBlur={() => setTouched(true)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void submit();
                  }
                }}
                aria-invalid={scriptError ? true : undefined}
                aria-describedby="script-help"
                placeholder="Write or paste your script here. Short, natural sentences work best."
              />
              <div id="script-help" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span aria-live="polite">
                  {words} {words === 1 ? "word" : "words"}
                  {words > 0 && <> · about {formatDuration(estimate.durationSeconds)} spoken</>}
                </span>
                <span className={cn(script.length > SCRIPT_MAX * 0.95 && "text-destructive")}>
                  {script.length}/{SCRIPT_MAX}
                </span>
              </div>
              {scriptError && (
                <p role="alert" className="text-sm text-destructive">
                  {scriptError}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Tip: press Ctrl+Enter (or Cmd+Enter) to generate. A pause only works if the chosen voice supports it
                — look for the &quot;Pauses&quot; tag in the voice list.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">2. Look, voice and format</CardTitle>
          </CardHeader>
          <CardContent className="space-y-6">
            {looks.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium" id="look-label">
                  Look
                </p>
                <div role="group" aria-labelledby="look-label" className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
                  {looks.map((look) => {
                    const ready = look.status === "ready";
                    const selected = look.id === lookId;
                    return (
                      <button
                        key={look.id}
                        type="button"
                        disabled={!ready}
                        aria-pressed={selected}
                        onClick={() => {
                          setLookId(look.id);
                          setLookPreviewOpen(false);
                        }}
                        className={cn(
                          "space-y-1 rounded-md border p-1 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40",
                          selected ? "border-primary ring-2 ring-primary" : "border-border hover:border-primary/50",
                        )}
                      >
                        <LookThumbnail previewUrl={look.previewUrl} name={look.name} />
                        <p className="truncate px-0.5 text-[11px] text-muted-foreground">
                          {ready ? look.name : `${look.name} (not ready)`}
                        </p>
                      </button>
                    );
                  })}
                </div>
                {lookError && touched && <p className="text-sm text-destructive">{lookError}</p>}
                {selectedLook?.videoUrl &&
                  (lookPreviewOpen ? (
                    <div className="space-y-2">
                      <video
                        key={selectedLook.id}
                        controls
                        autoPlay
                        playsInline
                        poster={selectedLook.previewUrl ?? undefined}
                        aria-label={`${selectedLook.name} intro clip`}
                        className="w-full max-w-xs rounded-md border"
                      >
                        <source src={selectedLook.videoUrl} type="video/mp4" />
                      </video>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setLookPreviewOpen(false)}>
                        Hide preview
                      </Button>
                    </div>
                  ) : (
                    <Button type="button" variant="outline" size="sm" onClick={() => setLookPreviewOpen(true)}>
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      Watch {selectedLook.name} intro
                    </Button>
                  ))}
              </div>
            )}

            {userId && (
              <BackgroundPicker
                userId={userId}
                value={background}
                supported={backgroundSupported}
                onChange={(media) => {
                  setBackground(media);
                  if (!media) setBackgroundAdjust(null);
                }}
                adjust={backgroundAdjust}
                onAdjustChange={setBackgroundAdjust}
                cutoutUrl={activeLook?.cutoutUrl ?? null}
                stockBackgrounds={stockBackgrounds}
                aspectRatio={aspectRatio}
              />
            )}

            <VoicePicker value={voice} onChange={setVoice} shortcuts={voiceShortcuts} />

            <Segmented
              label="Format"
              value={aspectRatio}
              onChange={setAspectRatio}
              options={VIDEO_ASPECT_RATIOS.map((r) => ({
                value: r,
                label: ASPECT_RATIO_LABEL[r].split(" ")[0],
                hint: r,
                detail: ASPECT_RATIO_BEST_FOR[r],
                icon: <RatioShape ratio={r} />,
              }))}
            />

            <div>
              <button
                type="button"
                aria-expanded={advancedOpen}
                aria-controls="advanced-settings"
                onClick={() => setAdvancedOpen((o) => !o)}
                className="flex items-center gap-1.5 rounded-sm text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <ChevronDown className={cn("h-4 w-4 transition-transform", advancedOpen && "rotate-180")} aria-hidden="true" />
                Advanced settings
              </button>
              {advancedOpen && (
                <div id="advanced-settings" className="mt-4 space-y-6">
                  <Segmented
                    label="Resolution"
                    columns={3}
                    value={resolution ?? "default"}
                    onChange={(v) => setResolution(v === "default" ? null : v)}
                    options={[
                      { value: "default", label: "Default", detail: RESOLUTION_HINT.default },
                      ...VIDEO_RESOLUTIONS.filter((r) => resolutionAllowed(engine, r)).map((r) => ({
                        value: r,
                        label: r === "4k" ? "4K" : r,
                        detail: RESOLUTION_HINT[r],
                      })),
                    ]}
                  />
                  <EnginePicker
                    value={engine}
                    onChange={(e) => {
                      setEngine(e);
                      // 4K is Standard only and Pro/Ultra (Avatar 6) are
                      // 1080p only, so clear a resolution the new engine
                      // can't render.
                      if (resolution && !resolutionAllowed(e, resolution)) setResolution(null);
                    }}
                    canViewCost={canViewCost}
                  />
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <aside className="lg:sticky lg:top-6 lg:self-start">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3. Review and generate</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="space-y-2 text-sm">
              <ReviewRow label="Avatar" value={selectedLook ? `${avatarName} · ${selectedLook.name}` : avatarName} />
              <ReviewRow label="Title" value={title.trim() || "Untitled"} />
              <ReviewRow label="Voice" value={voice ? voice.name : "Avatar's own voice"} />
              <ReviewRow
                label="Background"
                value={
                  background
                    ? background.kind === "VIDEO"
                      ? backgroundAdjust
                        ? "Your video, adjusted"
                        : "Your video"
                      : backgroundAdjust
                        ? "Your photo, adjusted"
                        : "Your photo"
                    : "Original"
                }
              />
              <ReviewRow label="Format" value={ASPECT_RATIO_LABEL[aspectRatio] ?? aspectRatio} />
              <ReviewRow label="Resolution" value={resolution ?? "Default"} />
              <ReviewRow label="Quality" value={ENGINE_LABEL[engine.toUpperCase() as VideoEngineValue]} />
            </dl>

            <div className="space-y-1.5 rounded-lg bg-muted/60 p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Estimated credits</span>
                <span className="font-medium">
                  {words > 0 ? `~${estimate.credits.toFixed(1)}` : "0"}
                </span>
              </div>
              {canViewCost && (
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Estimated cost</span>
                  <span className="font-medium">{words > 0 ? `~${formatCents(estimate.costCents)}` : "$0.00"}</span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Ready in</span>
                <span className="font-medium">
                  {words > 0 ? `${estimate.waitMinutesLow} to ${estimate.waitMinutesHigh} min` : "-"}
                </span>
              </div>
              <p className="pt-1 text-xs text-muted-foreground">
                Estimates are based on your script length. The final figure follows the finished video&apos;s
                actual length, and the wait is a rough guide only.
              </p>
            </div>

            {submitError && <SubmitErrorBanner error={submitError} onRetry={() => void submit()} />}

            <Button type="submit" size="lg" className="w-full" disabled={submitting || (touched && !canSubmit)}>
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Starting your video...
                </>
              ) : (
                <>
                  <Video className="h-4 w-4" aria-hidden="true" />
                  Generate video
                </>
              )}
            </Button>

            {(script.trim() || title.trim()) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full text-destructive hover:text-destructive"
                disabled={submitting}
                onClick={() => setDiscardTarget("current")}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Discard draft
              </Button>
            )}

            <p className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
              <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
              {draftSavedAt
                ? "Draft saved in this browser."
                : "Your script is saved as a draft in this browser as you type."}
            </p>
          </CardContent>
        </Card>
      </aside>
      <Dialog open={discardTarget !== null} onOpenChange={(o) => !o && setDiscardTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard this draft?</DialogTitle>
            <DialogDescription>
              {discardTarget === "saved"
                ? "The unsent draft saved in this browser will be deleted. This can't be undone."
                : "Your script, title and voice choice will be cleared, and the draft saved in this browser will be deleted. This can't be undone."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDiscardTarget(null)}>
              Keep draft
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => discardDraft(discardTarget ?? "current")}
            >
              Discard draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right font-medium">{value}</dd>
    </div>
  );
}

function SubmitErrorBanner({ error, onRetry }: { error: SubmitError; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="space-y-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-400"
    >
      <p className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {error.kind === "over_limit" && (
            <>
              <strong>You&apos;ve reached your video credit limit.</strong> {error.message}
            </>
          )}
          {error.kind === "no_subscription" && (
            <>
              <strong>An active plan is needed to generate videos.</strong> {error.message}
            </>
          )}
          {error.kind === "field" && <>Please check your details: {error.message}</>}
          {error.kind === "service" && (
            <>
              <strong>We couldn&apos;t start your video.</strong> {error.message}
            </>
          )}
          {error.kind === "network" && error.message}
        </span>
      </p>
      <div className="flex gap-2">
        {(error.kind === "service" || error.kind === "network") && (
          <Button type="button" variant="outline" size="xs" onClick={onRetry}>
            Try again
          </Button>
        )}
        {(error.kind === "over_limit" || error.kind === "no_subscription") && (
          <Button asChild variant="outline" size="xs">
            <Link href="/dashboard/billing">Go to billing</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
