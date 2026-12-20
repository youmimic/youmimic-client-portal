"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2, Plus, X } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { shrinkPhoto } from "@/lib/looks/shrink-photo";

// Optional photos that guide an AI look (an outfit, a background, a room),
// shared by the "New look" window and the Christmas banner. Same limits as
// lib/looks/reference-images.ts, which is server-only (it uses sharp).
export const PHOTO_MAX = 3;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

// The preview is a data: URL (the site's image policy doesn't allow blob:).
export type ReferencePhoto = { file: File; preview: string };

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// Adds a sentence to the end of a description, within the length limit.
// Returns null when it wouldn't fit.
export function appendSentence(prompt: string, sentence: string, max: number): string | null {
  const base = prompt.trim();
  const next = base ? `${base} ${sentence}` : sentence;
  return next.length > max ? null : next;
}

export function mentionsPhotos(prompt: string): boolean {
  return /\bphotos?\b/i.test(prompt);
}

// Ready-made sentences for each photo, so the client says what it's for.
function suggestions(n: number): string[] {
  return [`Use photo ${n} as the background.`, `I'm wearing the outfit in photo ${n}.`, `Match the colours and lighting in photo ${n}.`];
}

export function ReferencePhotosField({
  photos,
  onPhotosChange,
  rightsConfirmed,
  onRightsChange,
  prompt,
  onAddSentence,
  onError,
  onBusyChange,
  disabled,
}: {
  photos: ReferencePhoto[];
  onPhotosChange: (photos: ReferencePhoto[]) => void;
  rightsConfirmed: boolean;
  onRightsChange: (confirmed: boolean) => void;
  // The description, to nudge when it doesn't mention the photos yet.
  prompt: string;
  // Adds a suggested sentence to the description.
  onAddSentence: (sentence: string) => void;
  onError: (message: string | null) => void;
  onBusyChange?: (busy: boolean) => void;
  disabled?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  function setBusy(busy: boolean) {
    setAdding(busy);
    onBusyChange?.(busy);
  }

  async function addPhotos(list: FileList | null) {
    if (!list || list.length === 0) return;
    onError(null);
    const picked = Array.from(list);
    if (picked.some((f) => !PHOTO_TYPES.includes(f.type))) {
      onError("Use JPG, PNG or WebP photos.");
      return;
    }
    const room = PHOTO_MAX - photos.length;
    if (picked.length > room) onError(`You can add up to ${PHOTO_MAX} photos.`);
    setBusy(true);
    try {
      const added = await Promise.all(
        picked.slice(0, Math.max(0, room)).map(async (original) => {
          const file = await shrinkPhoto(original);
          return { file, preview: await readAsDataUrl(file) };
        }),
      );
      onPhotosChange([...photos, ...added].slice(0, PHOTO_MAX));
    } catch {
      onError("One of the photos couldn't be read. Try a different photo.");
    } finally {
      setBusy(false);
    }
  }

  function removePhoto(index: number) {
    const next = photos.filter((_, i) => i !== index);
    onPhotosChange(next);
    if (next.length === 0) onRightsChange(false);
  }

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">
        Photos <span className="font-normal text-muted-foreground">(optional)</span>
      </legend>
      <p className="text-xs text-muted-foreground">
        Add up to {PHOTO_MAX} photos of an outfit, a room or a background you&apos;d like. Your face stays the same.
      </p>
      <div className="flex flex-wrap gap-2">
        {photos.map((p, i) => (
          <div key={`${i}-${p.file.name}-${p.file.size}`} className="relative h-16 w-16 overflow-hidden rounded-md bg-muted ring-1 ring-foreground/10">
            {/* eslint-disable-next-line @next/next/no-img-element -- local preview (data: URL) */}
            <img src={p.preview} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
            <span className="absolute bottom-0.5 left-0.5 rounded bg-black/65 px-1 text-[10px] font-medium text-white" aria-hidden="true">
              Photo {i + 1}
            </span>
            <button
              type="button"
              onClick={() => removePhoto(i)}
              disabled={disabled}
              aria-label={`Remove photo ${i + 1}`}
              className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        ))}
        {photos.length < PHOTO_MAX && (
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={disabled || adding}
            className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-md border border-dashed text-[11px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            {adding ? (
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <ImagePlus className="h-4 w-4" aria-hidden="true" />
            )}
            Add photo
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept={PHOTO_TYPES.join(",")}
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            void addPhotos(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {photos.length > 0 && (
        <div className="space-y-2 rounded-md border border-sky-200 bg-sky-50 p-2.5 text-sm dark:border-sky-900/50 dark:bg-sky-950/30">
          <p className="text-sky-900 dark:text-sky-200">
            Now change the description to say what each photo is for, for example &ldquo;Use photo 1 as the
            background&rdquo; or &ldquo;I&apos;m wearing the outfit in photo 2&rdquo;. Tap a line below to add it.
          </p>
          <div className="space-y-1.5">
            {photos.map((_, i) => (
              <div key={i} className="flex flex-wrap gap-1.5">
                {suggestions(i + 1).map((s) => (
                  <button
                    key={s}
                    type="button"
                    disabled={disabled || prompt.includes(s)}
                    onClick={() => onAddSentence(s)}
                    className="inline-flex items-center gap-1 rounded-full border border-sky-300 bg-background px-2.5 py-0.5 text-xs transition-colors hover:border-sky-500 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:border-sky-800"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    {s}
                  </button>
                ))}
              </div>
            ))}
          </div>
          {!mentionsPhotos(prompt) && (
            <p className="text-xs text-amber-800 dark:text-amber-300" role="status">
              Your description doesn&apos;t mention your photos yet, so they may not be used the way you want.
            </p>
          )}
          <label className="flex items-start gap-2 pt-1">
            <Checkbox checked={rightsConfirmed} disabled={disabled} onCheckedChange={(v) => onRightsChange(v === true)} className="mt-0.5" />
            <span>I own these photos or have permission to use them, and no other person appears in them.</span>
          </label>
        </div>
      )}
    </fieldset>
  );
}
