"use client";

import { useState } from "react";
import Image from "next/image";
import { Loader2, Sparkles, UserCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { LOOK_PROMPT_MAX, type LookPreset } from "@/lib/looks/presets";
import { appendSentence, ReferencePhotosField, type ReferencePhoto } from "@/components/dashboard/avatar/reference-photos-field";

export type FilmedLookOption = { id: string; name: string; previewUrl: string | null };

type Step = "style" | "details";

// Two steps: pick a style, then adjust the description, the filmed look to
// start from and the shape. The server checks the description for safety
// before anything is made, so the wait after sending covers both.
export function NewLookDialog({
  open,
  onOpenChange,
  avatarId,
  avatarName,
  presets,
  filmedLooks,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  avatarId: string;
  avatarName: string;
  presets: LookPreset[];
  filmedLooks: FilmedLookOption[];
  onCreated: () => void;
}) {
  const [step, setStep] = useState<Step>("style");
  const [presetKey, setPresetKey] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [referenceLookId, setReferenceLookId] = useState(filmedLooks[0]?.id ?? "");
  const [aspectRatio, setAspectRatio] = useState<"16:9" | "9:16">("16:9");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<ReferencePhoto[]>([]);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [addingPhotos, setAddingPhotos] = useState(false);

  function clearPhotos() {
    setPhotos([]);
    setRightsConfirmed(false);
  }

  function addSentence(sentence: string) {
    const next = appendSentence(prompt, sentence, LOOK_PROMPT_MAX);
    if (next === null) setError(`The description is full (${LOOK_PROMPT_MAX} characters). Shorten it to add more.`);
    else setPrompt(next);
  }

  function reset() {
    setStep("style");
    setPresetKey(null);
    setPrompt("");
    setReferenceLookId(filmedLooks[0]?.id ?? "");
    setAspectRatio("16:9");
    setRequestId(crypto.randomUUID());
    setError(null);
    clearPhotos();
  }

  function choose(preset: LookPreset | null) {
    setPresetKey(preset?.key ?? null);
    setPrompt(preset?.prompt ?? "");
    setError(null);
    setStep("details");
  }

  async function send() {
    setSending(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("data", JSON.stringify({ requestId, presetKey, prompt, referenceLookId, aspectRatio, rightsConfirmed }));
      photos.forEach((p) => form.append("images", p.file));
      const res = await fetch(`/api/dashboard/avatars/${avatarId}/looks`, { method: "POST", body: form });
      if (res.status === 413) {
        setError("Those photos are too large together. Try fewer or smaller photos.");
        setRequestId(crypto.randomUUID());
        return;
      }
      const json = (await res.json().catch(() => null)) as
        | { error?: string; fieldErrors?: Record<string, string[] | undefined> }
        | null;
      if (!res.ok) {
        const fieldError = json?.fieldErrors ? Object.values(json.fieldErrors).flat().find(Boolean) : undefined;
        setError(fieldError ?? json?.error ?? "Something went wrong. Please try again.");
        // A refused or failed request made nothing, so the next try is new.
        setRequestId(crypto.randomUUID());
        return;
      }
      onCreated();
      onOpenChange(false);
      reset();
    } catch {
      setError("We couldn't reach the portal. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  const tooShort = prompt.trim().length < 10;
  const needsRights = photos.length > 0 && !rightsConfirmed;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (sending) return;
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New look for {avatarName}</DialogTitle>
          <DialogDescription>
            {step === "style"
              ? "Pick a style to start from. You can change the description on the next step."
              : "Describe the outfit and setting. Your face and voice stay the same."}
          </DialogDescription>
        </DialogHeader>

        {step === "style" ? (
          <ul className="grid max-h-[60vh] grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2" aria-label="Styles">
            {presets.map((p) => (
              <li key={p.key}>
                <button
                  type="button"
                  onClick={() => choose(p)}
                  className="flex h-full w-full flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className="flex items-center gap-2 font-medium">
                    {p.name}
                    {p.tag && (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-800 dark:bg-red-900/30 dark:text-red-300">
                        {p.tag}
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground">{p.blurb}</span>
                </button>
              </li>
            ))}
            <li>
              <button
                type="button"
                onClick={() => choose(null)}
                className="flex h-full w-full flex-col items-start gap-1 rounded-lg border border-dashed p-3 text-left transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="font-medium">Write your own</span>
                <span className="text-xs text-muted-foreground">Start with an empty description.</span>
              </button>
            </li>
          </ul>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="look-prompt">Description</Label>
              <Textarea
                id="look-prompt"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value.slice(0, LOOK_PROMPT_MAX))}
                rows={5}
                disabled={sending}
                placeholder="For example: a navy blazer over a white shirt, in a bright office with plants"
              />
              <p className="flex justify-between text-xs text-muted-foreground">
                <span>Change clothes, setting, lighting or style. People, logos and uniforms can&apos;t be added.</span>
                <span aria-live="polite">
                  {prompt.length}/{LOOK_PROMPT_MAX}
                </span>
              </p>
            </div>

            <ReferencePhotosField
              photos={photos}
              onPhotosChange={setPhotos}
              rightsConfirmed={rightsConfirmed}
              onRightsChange={setRightsConfirmed}
              prompt={prompt}
              onAddSentence={addSentence}
              onError={setError}
              onBusyChange={setAddingPhotos}
              disabled={sending}
            />

            {filmedLooks.length > 1 && (
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">Start from</legend>
                <div className="flex flex-wrap gap-2">
                  {filmedLooks.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      aria-pressed={referenceLookId === l.id}
                      title={l.name}
                      disabled={sending}
                      onClick={() => setReferenceLookId(l.id)}
                      className={cn(
                        "relative h-14 w-14 overflow-hidden rounded-md bg-muted ring-1 ring-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                        referenceLookId === l.id && "ring-2 ring-primary",
                      )}
                    >
                      {l.previewUrl ? (
                        <Image src={l.previewUrl} alt={l.name} fill unoptimized className="object-cover" sizes="56px" />
                      ) : (
                        <UserCircle2 className="m-auto h-full w-6 text-muted-foreground/40" aria-hidden="true" />
                      )}
                    </button>
                  ))}
                </div>
              </fieldset>
            )}

            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">Shape</legend>
              <div role="group" className="flex gap-2">
                {(
                  [
                    ["16:9", "Landscape"],
                    ["9:16", "Portrait"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={aspectRatio === value}
                    disabled={sending}
                    onClick={() => setAspectRatio(value)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      aspectRatio === value
                        ? "border-primary bg-primary/10 font-medium"
                        : "border-border text-muted-foreground hover:border-primary/50",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>

            {sending && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                Starting your look. This can take up to a minute.
              </p>
            )}
            {error && (
              <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-900/30 dark:text-red-300" role="alert">
                {error}
              </p>
            )}
          </div>
        )}

        {step === "details" && (
          <DialogFooter>
            <Button type="button" variant="outline" disabled={sending} onClick={() => setStep("style")}>
              Back
            </Button>
            <Button type="button" disabled={sending || addingPhotos || tooShort || needsRights || !referenceLookId} onClick={() => void send()}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              {sending ? "Working..." : "Create look"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
