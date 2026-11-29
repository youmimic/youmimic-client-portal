"use client";

import { useEffect, useId, useState } from "react";
import { Images, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { BackgroundMediaRef } from "@/lib/projects/rules";
import { cn } from "@/lib/utils";

type Kind = "IMAGE" | "VIDEO";
type Item = { id: string; kind: Kind; thumbUrl: string; previewVideoUrl: string | null; width: number; height: number; durationSeconds: number | null; contributor: string; pageUrl: string };

// Video suggestions favour clips usually filmed on a tripod (time-lapses,
// interiors, weather, loops), checked against Pixabay results 2026-11-28:
// a moving camera looks odd behind a still avatar.
const SUGGESTIONS: Record<Kind, string[]> = {
  IMAGE: ["office", "city", "nature", "abstract", "beach", "technology"],
  VIDEO: ["office timelapse", "clouds timelapse", "rain window", "fireplace", "cafe interior", "library", "bokeh", "abstract background", "loop background"],
};
const DEFAULT_QUERY: Record<Kind, string> = { IMAGE: "office", VIDEO: "office timelapse" };

// Free photo and video backgrounds from Pixabay. Results come from our own
// server (key kept private, results cached for 24 hours); thumbnails are
// shown straight from Pixabay, which its API allows for search results. A
// picked item is copied into the user's own background folder before use.
export function StockBackgroundBrowser({ onPick, disabled }: { onPick: (media: BackgroundMediaRef) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("IMAGE");
  const [draft, setDraft] = useState(DEFAULT_QUERY.IMAGE);
  const [query, setQuery] = useState(DEFAULT_QUERY.IMAGE);
  const [items, setItems] = useState<Item[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [reduceMotion] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const searchId = useId();

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const controller = new AbortController();
    fetch(`/api/dashboard/media/stock?kind=${kind}&q=${encodeURIComponent(query)}&page=${page}`, { signal: controller.signal })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as { items?: Item[]; hasMore?: boolean; error?: string; configured?: boolean };
        if (!alive) return;
        if (!res.ok || json.configured === false) {
          setError(json.configured === false ? "Free backgrounds aren't set up yet." : (json.error ?? "Couldn't search. Please try again."));
          return;
        }
        setItems((prev) => (page === 1 ? (json.items ?? []) : [...prev, ...(json.items ?? [])]));
        setHasMore(!!json.hasMore);
      })
      .catch(() => alive && !controller.signal.aborted && setError("Couldn't reach the server. Check your connection."))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      controller.abort();
    };
  }, [open, kind, query, page]);

  function search(next: { kind?: Kind; query?: string; page?: number }) {
    setError(null);
    setLoading(true);
    if (next.kind !== undefined) setKind(next.kind);
    if (next.query !== undefined) setQuery(next.query);
    setPage(next.page ?? 1);
    if ((next.page ?? 1) === 1) setItems([]);
  }

  async function pick(item: Item) {
    setPicking(item.id);
    setError(null);
    try {
      const res = await fetch("/api/dashboard/media/stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: item.kind, id: item.id }),
      });
      const json = (await res.json().catch(() => ({}))) as Partial<BackgroundMediaRef> & { error?: string };
      if (!res.ok || !json.id || !json.url || !json.kind) throw new Error(json.error ?? "Couldn't add that background. Please try again.");
      onPick({ id: json.id, kind: json.kind, url: json.url });
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add that background. Please try again.");
    } finally {
      setPicking(null);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => {
          setOpen(true);
          search({});
        }}
      >
        <Images className="h-3.5 w-3.5" aria-hidden="true" />
        Browse free backgrounds
      </Button>

      <Dialog open={open} onOpenChange={(o) => !picking && setOpen(o)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Free backgrounds</DialogTitle>
            <DialogDescription>
              Free to use in your videos. Avoid ones with recognisable people or brand logos.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Background type" className="inline-flex rounded-md border p-0.5">
              {(["IMAGE", "VIDEO"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => {
                    if (k === kind) return;
                    setDraft(DEFAULT_QUERY[k]);
                    search({ kind: k, query: DEFAULT_QUERY[k] });
                  }}
                  className={cn(
                    "rounded px-3 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    kind === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {k === "IMAGE" ? "Photos" : "Videos"}
                </button>
              ))}
            </div>
            <form
              role="search"
              className="flex min-w-0 flex-1 items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                search({ query: draft });
              }}
            >
              <label htmlFor={searchId} className="sr-only">
                Search free backgrounds
              </label>
              <Input id={searchId} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="e.g. office, beach, city at night" maxLength={100} />
              <Button type="submit" size="sm" disabled={loading}>
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                Search
              </Button>
            </form>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {SUGGESTIONS[kind].map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setDraft(s);
                  search({ query: s });
                }}
                className="rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground hover:border-primary/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {s}
              </button>
            ))}
          </div>

          {kind === "VIDEO" && (
            <div className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
              <p className="font-medium text-foreground">Pick a clip where the camera stays still</p>
              <p className="mt-0.5">
                Only things in the scene should move: clouds, rain, a fire, people in the distance. Drone, driving or
                walking shots look odd behind your avatar. {reduceMotion ? "Click the play badge" : "Hover over a clip"} to preview it.
              </p>
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3" aria-busy={loading}>
            {items.map((item) => (
              <li
                key={`${item.kind}-${item.id}`}
                onMouseEnter={() => !reduceMotion && item.previewVideoUrl && setPreviewing(item.id)}
                onMouseLeave={() => setPreviewing((p) => (p === item.id ? null : p))}
                onFocus={() => !reduceMotion && item.previewVideoUrl && setPreviewing(item.id)}
                onBlur={() => setPreviewing((p) => (p === item.id ? null : p))}
                className="relative"
              >
                <button
                  type="button"
                  disabled={picking !== null}
                  onClick={() => void pick(item)}
                  className="group relative block aspect-video w-full overflow-hidden rounded-md bg-muted ring-1 ring-foreground/10 transition-shadow hover:ring-2 hover:ring-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60"
                  aria-label={`Use this ${item.kind === "VIDEO" ? "video" : "photo"} by ${item.contributor}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- Pixabay search thumbnail (temporary display is allowed) */}
                  <img src={item.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                  {previewing === item.id && item.previewVideoUrl && (
                    <video
                      src={item.previewVideoUrl}
                      muted
                      loop
                      autoPlay
                      playsInline
                      aria-hidden="true"
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  )}
                  {item.kind === "VIDEO" && item.durationSeconds !== null && (
                    <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[11px] text-white">
                      {item.durationSeconds}s
                    </span>
                  )}
                  {item.kind === "VIDEO" && !reduceMotion && previewing !== item.id && (
                    <span className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[11px] text-white">Preview</span>
                  )}
                  {picking === item.id && (
                    <span className="absolute inset-0 flex items-center justify-center bg-background/70" role="status">
                      <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                      <span className="sr-only">Adding this background</span>
                    </span>
                  )}
                </button>
                {reduceMotion && item.kind === "VIDEO" && item.previewVideoUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewing((p) => (p === item.id ? null : item.id))}
                    className="absolute left-1 top-1 rounded bg-black/70 px-1.5 py-0.5 text-[11px] text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    aria-label={previewing === item.id ? "Stop preview" : "Play preview"}
                  >
                    {previewing === item.id ? "Stop" : "Play"}
                  </button>
                )}
              </li>
            ))}
          </ul>

          {loading && (
            <p className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground" role="status">
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Searching
            </p>
          )}
          {!loading && !error && items.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">Nothing found. Try another word.</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Photos and videos from{" "}
              <a href="https://pixabay.com/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                Pixabay
              </a>
              {kind === "VIDEO" ? ". Videos take a little longer to add." : "."}
            </p>
            {hasMore && !loading && (
              <Button type="button" variant="outline" size="sm" onClick={() => search({ page: page + 1 })}>
                Load more
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
