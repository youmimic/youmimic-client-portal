"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Library, Pause, Play, Search, Sparkles, Timer, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { splitVoiceName, type VoiceShortcut } from "@/lib/video-display";

export type VoiceOption = {
  voice_id: string;
  name: string;
  language: string | null;
  gender: string | null;
  preview_audio_url: string | null;
  // Whether this voice honours a `<break time="1s"/>` pause tag in the
  // script. Shown as a badge here, at the point of choosing a voice, rather
  // than trying to re-check it later wherever the script is written.
  support_pause?: boolean;
};

// Confirmed live against the real voice catalogue (2026-09-28): every value
// here is an exact match the provider recognises for its `language` filter.
// This is a curated list rather than free text on purpose — the provider
// doesn't reject an unrecognised language, it silently falls back to a
// generic "Multilingual" set, so a typo would look like a real result
// instead of an error. The raw catalogue also has junk values (blanks,
// "unknown", stray "en" codes, inconsistent trailing spaces) not worth
// exposing here.
const LANGUAGE_OPTIONS = [
  "Arabic",
  "Chinese",
  "Czech",
  "Danish",
  "Dutch",
  "English",
  "Filipino",
  "French",
  "German",
  "Hindi",
  "Hungarian",
  "Indonesian",
  "Italian",
  "Japanese",
  "Korean",
  "Norwegian",
  "Polish",
  "Portuguese",
  "Romanian",
  "Russian",
  "Slovak",
  "Spanish",
  "Turkish",
  "Ukrainian",
  "Vietnamese",
] as const;

// The provider filters by gender server-side (checked live 2026-12-17:
// gender=female / gender=male return only that gender).
const GENDER_OPTIONS = [
  { value: "", label: "Any" },
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
] as const;

// How many avatar voices each group shows before "Show all".
const SHORTCUTS_SHOWN = 3;

const selectClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 sm:w-auto";

const rowClass = (selected: boolean) =>
  cn(
    "flex w-full min-w-0 items-center gap-2 rounded-md border px-2.5 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    selected ? "border-primary bg-primary/5 ring-2 ring-primary" : "border-transparent hover:bg-muted",
  );

export type SelectedVoice = { id: string; name: string } | null;

type LoadState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready" };

function capitalise(value: string): string {
  return value ? value[0].toUpperCase() + value.slice(1) : value;
}

function SectionHeading({ id, icon: Icon, title, hint }: { id: string; icon: typeof UserRound; title: string; hint: string }) {
  return (
    <div className="px-1">
      <h3 id={id} className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        {title}
      </h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

function ShortcutGroup({
  title,
  hint,
  icon,
  shortcuts,
  value,
  onChange,
}: {
  title: string;
  hint: string;
  icon: typeof UserRound;
  shortcuts: VoiceShortcut[];
  value: SelectedVoice;
  onChange: (voice: SelectedVoice) => void;
}) {
  const headingId = useId();
  const [showAll, setShowAll] = useState(false);
  if (shortcuts.length === 0) return null;
  // Keep a picked voice visible even when the group is collapsed.
  const selectedIndex = shortcuts.findIndex((s) => s.voiceId === value?.id);
  const collapsed = !showAll && shortcuts.length > SHORTCUTS_SHOWN;
  const shown = collapsed
    ? shortcuts.filter((_, i) => i < SHORTCUTS_SHOWN || i === selectedIndex)
    : shortcuts;
  return (
    <section aria-labelledby={headingId} className="space-y-1.5">
      <SectionHeading id={headingId} icon={icon} title={title} hint={hint} />
      <ul className="space-y-1">
        {shown.map((shortcut) => {
          const selected = value?.id === shortcut.voiceId;
          return (
            <li key={shortcut.voiceId}>
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => onChange({ id: shortcut.voiceId, name: shortcut.voiceName })}
                className={rowClass(selected)}
              >
                <span className="min-w-0 flex-1 truncate">{shortcut.label}</span>
                {selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
              </button>
            </li>
          );
        })}
      </ul>
      {shortcuts.length > SHORTCUTS_SHOWN && (
        <button
          type="button"
          onClick={() => setShowAll((v) => !v)}
          aria-expanded={showAll}
          className="px-1 text-xs font-medium text-primary underline-offset-2 hover:underline"
        >
          {showAll ? "Show fewer" : `Show all ${shortcuts.length}`}
        </button>
      )}
    </section>
  );
}

// Voice choice in clearly labelled groups: the default first, then voices of
// the person's own avatars, then shared avatars' voices, then the full
// catalogue with filters and a preview button on every row. The catalogue
// only loads when the panel is first opened, so the workspace itself stays
// quick. A null selection means the default (see defaultLabel).
export function VoicePicker({
  value,
  onChange,
  defaultLabel = "Avatar's own voice (default)",
  defaultHint = "The voice that comes with this avatar.",
  disabled = false,
  shortcuts = [],
}: {
  value: SelectedVoice;
  onChange: (voice: SelectedVoice) => void;
  // What "no voice chosen" means in the current context, for example
  // "Using project voice: Emma".
  defaultLabel?: string;
  // One line under the default option explaining it. Pass null for none.
  defaultHint?: string | null;
  disabled?: boolean;
  // Voices of other avatars this person can use, so they don't need to know
  // that avatar's voice name to find it. Own avatars and shared avatars are
  // listed in separate groups. See lib/video-display.ts's avatarVoiceShortcuts.
  shortcuts?: VoiceShortcut[];
}) {
  const panelId = useId();
  const catalogueHeadingId = useId();
  const [open, setOpen] = useState(false);
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [load, setLoad] = useState<LoadState>({ kind: "idle" });
  const [nextToken, setNextToken] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // "" means every language / any gender, same as leaving the filter off.
  const [language, setLanguage] = useState("");
  const [gender, setGender] = useState("");
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const ownShortcuts = shortcuts.filter((s) => !s.shared);
  const sharedShortcuts = shortcuts.filter((s) => s.shared);

  const loadVoices = useCallback(
    async (opts: { token?: string; language?: string; gender?: string } = {}) => {
      setLoad({ kind: "loading" });
      try {
        const qs = new URLSearchParams();
        if (opts.token) qs.set("token", opts.token);
        if (opts.language) qs.set("language", opts.language);
        if (opts.gender) qs.set("gender", opts.gender);
        const res = await fetch(`/api/dashboard/voices${qs.toString() ? `?${qs}` : ""}`);
        const json = (await res.json().catch(() => ({}))) as {
          voices?: VoiceOption[];
          hasMore?: boolean;
          nextToken?: string | null;
          error?: string;
        };
        if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
        setVoices((prev) => (opts.token ? [...prev, ...(json.voices ?? [])] : (json.voices ?? [])));
        setNextToken(json.hasMore ? (json.nextToken ?? null) : null);
        setLoad({ kind: "ready" });
      } catch (e) {
        setLoad({ kind: "error", message: e instanceof Error ? e.message : "Could not load voices." });
      }
    },
    [],
  );

  // Changing a filter starts a fresh, server-side filtered list rather than
  // re-filtering whatever page happened to load already. Otherwise a voice
  // further down the catalogue (most of it is English) would look like it
  // doesn't exist until "Load more" was clicked enough times to reach it.
  function applyFilters(next: { language?: string; gender?: string }) {
    const nextLanguage = next.language ?? language;
    const nextGender = next.gender ?? gender;
    setLanguage(nextLanguage);
    setGender(nextGender);
    setVoices([]);
    setNextToken(null);
    void loadVoices({ language: nextLanguage || undefined, gender: nextGender || undefined });
  }

  useEffect(() => {
    return () => audioRef.current?.pause();
  }, []);

  function togglePreview(voice: VoiceOption) {
    if (!voice.preview_audio_url) return;
    if (playingId === voice.voice_id) {
      audioRef.current?.pause();
      setPlayingId(null);
      return;
    }
    audioRef.current?.pause();
    const audio = new Audio(voice.preview_audio_url);
    audio.onended = () => setPlayingId(null);
    audio.onerror = () => setPlayingId(null);
    audioRef.current = audio;
    setPlayingId(voice.voice_id);
    void audio.play().catch(() => setPlayingId(null));
  }

  function toggleOpen() {
    if (open) {
      audioRef.current?.pause();
      setPlayingId(null);
    } else if (load.kind === "idle") {
      // Load lazily the first time the panel opens.
      void loadVoices();
    }
    setOpen((o) => !o);
  }

  const q = query.trim().toLowerCase();
  const visible = q ? voices.filter((v) => v.name.toLowerCase().includes(q)) : voices;
  const anyPauseBadge = visible.some((v) => v.support_pause);
  const filtersLoadMore = { language: language || undefined, gender: gender || undefined };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Voice</p>
          <p className="truncate text-xs text-muted-foreground">{value ? value.name : defaultLabel}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={open}
          aria-controls={panelId}
          disabled={disabled}
          onClick={toggleOpen}
        >
          {open ? "Done" : "Change voice"}
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden="true" />
        </Button>
      </div>

      {open && (
        <div id={panelId} className="space-y-4 rounded-lg border p-2.5">
          {/* The default comes first and stays put, outside the scrolling list. */}
          <button type="button" aria-pressed={value === null} onClick={() => onChange(null)} className={rowClass(value === null)}>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{defaultLabel}</span>
              {defaultHint && <span className="block text-xs text-muted-foreground">{defaultHint}</span>}
            </span>
            {value === null && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
          </button>

          <ShortcutGroup
            title="Your avatars' voices"
            hint="Use the voice of another avatar on your account."
            icon={UserRound}
            shortcuts={ownShortcuts}
            value={value}
            onChange={onChange}
          />

          <ShortcutGroup
            title="Shared avatars' voices"
            hint="Voices of the shared avatars everyone can use."
            icon={Library}
            shortcuts={sharedShortcuts}
            value={value}
            onChange={onChange}
          />

          <section aria-labelledby={catalogueHeadingId} className="space-y-2">
            <SectionHeading
              id={catalogueHeadingId}
              icon={Sparkles}
              title="More voices"
              hint="Choose a language, then press play to hear a voice before you pick it."
            />

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <select
                value={language}
                onChange={(e) => applyFilters({ language: e.target.value })}
                aria-label="Language"
                className={selectClass}
              >
                <option value="">All languages</option>
                {LANGUAGE_OPTIONS.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
              <div role="group" aria-label="Voice gender" className="inline-flex rounded-lg border p-0.5">
                {GENDER_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={gender === option.value}
                    onClick={() => applyFilters({ gender: option.value })}
                    className={cn(
                      "flex-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      gender === option.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find a voice by name"
                aria-label="Find a voice by name"
                className="pl-8"
              />
            </div>

            <ul className="max-h-72 space-y-1 overflow-y-auto pr-1" aria-label="Voices">
              {load.kind === "loading" &&
                voices.length === 0 &&
                Array.from({ length: 4 }).map((_, i) => (
                  <li key={i}>
                    <Skeleton className="h-12 w-full" />
                  </li>
                ))}

              {visible.map((voice) => {
                const selected = value?.id === voice.voice_id;
                const playing = playingId === voice.voice_id;
                const { title, description } = splitVoiceName(voice.name);
                const details = [description, voice.language, voice.gender ? capitalise(voice.gender) : null].filter(Boolean).join(" · ");
                return (
                  <li key={voice.voice_id} className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => onChange({ id: voice.voice_id, name: voice.name })}
                      className={rowClass(selected)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate font-medium">{title}</span>
                          {voice.support_pause && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              <Timer className="h-2.5 w-2.5" aria-hidden="true" />
                              Pauses
                            </span>
                          )}
                        </span>
                        <span className="block text-xs text-muted-foreground">{details || "No details"}</span>
                      </span>
                      {selected && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={!voice.preview_audio_url}
                      aria-label={
                        !voice.preview_audio_url
                          ? `No sample available for ${title}`
                          : `${playing ? "Stop" : "Play"} a sample of ${title}`
                      }
                      onClick={() => togglePreview(voice)}
                    >
                      {playing ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                    </Button>
                  </li>
                );
              })}

              {load.kind === "loading" && voices.length > 0 && (
                <li>
                  <Skeleton className="h-12 w-full" />
                </li>
              )}
            </ul>

            {load.kind === "ready" && visible.length === 0 && (
              <p className="px-1 text-sm text-muted-foreground" role="status">
                {q
                  ? nextToken
                    ? "No match in the voices loaded so far. Load more to keep looking."
                    : "No voices match that name."
                  : language || gender
                    ? "No voices match these filters."
                    : "No voices are available right now."}
              </p>
            )}

            {load.kind === "error" && (
              <div
                role="alert"
                className="flex items-center justify-between gap-2 rounded-md bg-destructive/10 px-2.5 py-2 text-sm text-destructive"
              >
                <span>Couldn&apos;t load voices. {load.message}</span>
                <Button type="button" variant="outline" size="xs" onClick={() => void loadVoices(filtersLoadMore)}>
                  Try again
                </Button>
              </div>
            )}

            {nextToken && load.kind === "ready" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => void loadVoices({ token: nextToken, ...filtersLoadMore })}
              >
                Load more voices
              </Button>
            )}

            {anyPauseBadge && (
              <p className="flex items-start gap-1.5 px-1 text-xs text-muted-foreground">
                <Timer className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Pauses: this voice will pause where you use Insert pause in your script.</span>
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
