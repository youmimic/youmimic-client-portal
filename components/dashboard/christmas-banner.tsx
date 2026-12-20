"use client";

import { useState, useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Gift, ImagePlus, Loader2, UserCircle2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { LOOK_PROMPT_MAX } from "@/lib/looks/presets";
import { appendSentence, ReferencePhotosField, type ReferencePhoto } from "@/components/dashboard/avatar/reference-photos-field";

export type ChristmasAvatarOption = {
  id: string;
  name: string;
  previewUrl: string | null;
  filmedLooks: { id: string; name: string; previewUrl: string | null }[];
  // Why a new look can't be made for this avatar right now, if it can't.
  blockedReason: string | null;
};

export type ChristmasStyle = { key: string; name: string; blurb: string; prompt: string };

const DISMISS_KEY = "ym-christmas-2026-dismissed";
// Neil's Christmas message, made with his own AI Christmas look (2026-12-20).
const VIDEO_SRC = "/christmas/neil-christmas-message.mp4";
const POSTER_SRC = "/christmas/neil-christmas-poster.jpg";

function readDismissed() {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false; // Storage blocked: the banner just stays.
  }
}
const noSubscribe = () => () => {};

// Christmas banner on the dashboard home: Neil's message, and a one-click
// Christmas look of the client's own avatar (the "christmas-2026" style as it
// is, no editing). With several avatars or filmed looks, the client picks which
// to start from first.
export function ChristmasBanner({ styles, avatars }: { styles: ChristmasStyle[]; avatars: ChristmasAvatarOption[] }) {
  const router = useRouter();
  const [styleKey, setStyleKey] = useState(styles[0]?.key ?? "");
  const style = styles.find((s) => s.key === styleKey) ?? styles[0];
  // The client's own wording, once they edit it (only offered with photos).
  const [customPrompt, setCustomPrompt] = useState<string | null>(null);
  const prompt = customPrompt ?? style?.prompt ?? "";
  const [photos, setPhotos] = useState<ReferencePhoto[]>([]);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [addingPhotos, setAddingPhotos] = useState(false);
  const dismissedBefore = useSyncExternalStore(noSubscribe, readDismissed, () => false);
  const [dismissedNow, setDismissed] = useState(false);
  const dismissed = dismissedBefore || dismissedNow;
  const [open, setOpen] = useState(false);
  const [avatarId, setAvatarId] = useState(() => avatars.find((a) => !a.blockedReason)?.id ?? avatars[0]?.id ?? "");
  const [lookId, setLookId] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (dismissed) return null;

  const avatar = avatars.find((a) => a.id === avatarId);
  const chosenLook = avatar?.filmedLooks.find((l) => l.id === lookId) ?? avatar?.filmedLooks[0];
  const anyAvailable = avatars.some((a) => !a.blockedReason);
  const oneClick = avatars.length === 1 && (avatars[0].filmedLooks.length === 1);

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Not remembered; it shows again next visit.
    }
  }

  async function create() {
    if (!avatar || !chosenLook || !style) return;
    setSending(true);
    setError(null);
    try {
      const details = { requestId, presetKey: style.key, prompt, referenceLookId: chosenLook.id, aspectRatio: "16:9", rightsConfirmed };
      let res: Response;
      if (photos.length > 0) {
        const form = new FormData();
        form.set("data", JSON.stringify(details));
        photos.forEach((p) => form.append("images", p.file));
        res = await fetch(`/api/dashboard/avatars/${avatar.id}/looks`, { method: "POST", body: form });
      } else {
        res = await fetch(`/api/dashboard/avatars/${avatar.id}/looks`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(details),
        });
      }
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
        setRequestId(crypto.randomUUID());
        return;
      }
      setPhotos([]);
      setRightsConfirmed(false);
      setCustomPrompt(null);
      setDone(avatar.name);
      setOpen(false);
      setRequestId(crypto.randomUUID());
      router.refresh();
    } catch {
      setError("We couldn't reach the portal. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  function start() {
    setError(null);
    if (oneClick && photos.length === 0) void create();
    else setOpen(true);
  }

  function addSentence(sentence: string) {
    const next = appendSentence(prompt, sentence, LOOK_PROMPT_MAX);
    if (next === null) setError(`The description is full (${LOOK_PROMPT_MAX} characters). Shorten it to add more.`);
    else setCustomPrompt(next);
  }

  const needsRights = photos.length > 0 && !rightsConfirmed;
  const tooShort = prompt.trim().length < 10;

  return (
    <section
      aria-labelledby="christmas-heading"
      className="relative overflow-hidden rounded-xl border border-red-200 bg-gradient-to-br from-red-50 via-background to-green-50 dark:border-red-900/40 dark:from-red-950/30 dark:via-background dark:to-green-950/20"
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Hide the Christmas banner"
        className="absolute right-2 top-2 z-10 rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="grid gap-0 md:grid-cols-[minmax(0,22rem)_1fr]">
        <div className="relative aspect-video w-full bg-black">
          <video controls playsInline preload="none" poster={POSTER_SRC} className="h-full w-full object-cover" aria-label="A Christmas message from Neil">
            <source src={VIDEO_SRC} type="video/mp4" />
          </video>
        </div>
        <div className="flex flex-col justify-center gap-3 p-4 pr-10 sm:p-5 sm:pr-12">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-red-700 dark:text-red-300">
              <Gift className="h-3.5 w-3.5" aria-hidden="true" />
              Merry Christmas
            </p>
            <h2 id="christmas-heading" className="mt-1 text-lg font-semibold tracking-tight">
              Get your avatar ready for Christmas
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Neil made his Christmas message with a festive look of his own avatar. You can make one too. Pick a style, for the
              season, from a summer Christmas to a classic Christmas jumper. It&apos;s ready in a few minutes and works in every video.
            </p>
          </div>

          {done ? (
            <p className="flex items-start gap-2 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800 dark:bg-green-950/30 dark:text-green-300" role="status">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Your Christmas look for {done} is being made. It&apos;ll appear on your{" "}
                <Link href="/dashboard/avatars" className="font-medium underline">
                  Avatars page
                </Link>{" "}
                in a few minutes.
              </span>
            </p>
          ) : avatars.length === 0 ? (
            <p className="text-sm text-muted-foreground">Once your own avatar is ready, you can make its Christmas look here in one click.</p>
          ) : (
            <div className="space-y-3">
            {styles.length > 1 && (
              <fieldset>
                <legend className="sr-only">Christmas style</legend>
                <div className="flex flex-wrap gap-2">
                  {styles.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      aria-pressed={style?.key === s.key}
                      title={s.blurb}
                      disabled={sending}
                      onClick={() => {
                        setStyleKey(s.key);
                        setCustomPrompt(null);
                      }}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
                        style?.key === s.key ? "border-red-600 bg-red-600 text-white dark:border-red-500 dark:bg-red-500" : "bg-background hover:border-red-400",
                      )}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
                {style && <p className="mt-1.5 text-xs text-muted-foreground">{style.blurb}</p>}
              </fieldset>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" onClick={start} disabled={sending || !anyAvailable}>
                {sending ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Gift className="h-4 w-4" aria-hidden="true" />}
                {sending ? "Starting..." : "Make my Christmas look"}
              </Button>
              {anyAvailable && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setError(null);
                    setOpen(true);
                  }}
                  disabled={sending}
                >
                  <ImagePlus className="h-4 w-4" aria-hidden="true" />
                  Add photos
                </Button>
              )}
              {!anyAvailable && <span className="text-xs text-muted-foreground">{avatars[0].blockedReason}</span>}
            </div>
            </div>
          )}
          {error && !open && (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>

      <Dialog open={open} onOpenChange={(o) => !sending && setOpen(o)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Make a Christmas look{style ? `: ${style.name}` : ""}</DialogTitle>
            <DialogDescription>
              Choose the avatar and the look to start from, and add photos if you like. Your face and voice stay the same.
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">

          {avatars.length > 1 && (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">Avatar</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {avatars.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    aria-pressed={avatarId === a.id}
                    disabled={!!a.blockedReason || sending}
                    title={a.blockedReason ?? a.name}
                    onClick={() => {
                      setAvatarId(a.id);
                      setLookId("");
                    }}
                    className={cn(
                      "flex items-center gap-2 rounded-lg border p-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
                      avatarId === a.id ? "border-primary bg-primary/10" : "hover:border-primary/50",
                    )}
                  >
                    <span className="relative h-8 w-8 shrink-0 overflow-hidden rounded-md bg-muted">
                      {a.previewUrl ? (
                        <Image src={a.previewUrl} alt="" fill unoptimized className="object-cover" sizes="32px" />
                      ) : (
                        <UserCircle2 className="m-auto h-full w-5 text-muted-foreground/40" aria-hidden="true" />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{a.name}</span>
                      {a.blockedReason && <span className="block truncate text-xs text-muted-foreground">{a.blockedReason}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {avatar && avatar.filmedLooks.length > 1 && (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">Start from</legend>
              <div className="flex flex-wrap gap-2">
                {avatar.filmedLooks.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    aria-pressed={chosenLook?.id === l.id}
                    title={l.name}
                    disabled={sending}
                    onClick={() => setLookId(l.id)}
                    className={cn(
                      "relative h-14 w-14 overflow-hidden rounded-md bg-muted ring-1 ring-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                      chosenLook?.id === l.id && "ring-2 ring-primary",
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

          <ReferencePhotosField
            photos={photos}
            onPhotosChange={(next) => {
              setPhotos(next);
              if (next.length === 0) setCustomPrompt(null);
            }}
            rightsConfirmed={rightsConfirmed}
            onRightsChange={setRightsConfirmed}
            prompt={prompt}
            onAddSentence={addSentence}
            onError={setError}
            onBusyChange={setAddingPhotos}
            disabled={sending}
          />

          {photos.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="christmas-prompt">Description</Label>
              <Textarea
                id="christmas-prompt"
                value={prompt}
                onChange={(e) => setCustomPrompt(e.target.value.slice(0, LOOK_PROMPT_MAX))}
                rows={5}
                disabled={sending}
              />
              <p className="text-right text-xs text-muted-foreground" aria-live="polite">
                {prompt.length}/{LOOK_PROMPT_MAX}
              </p>
            </div>
          )}

          {error && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-900/30 dark:text-red-300" role="alert">
              {error}
            </p>
          )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={sending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={sending || addingPhotos || needsRights || tooShort || !avatar || !!avatar.blockedReason || !chosenLook} onClick={() => void create()}>
              {sending ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Gift className="h-4 w-4" aria-hidden="true" />}
              {sending ? "Starting..." : "Make Christmas look"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
