"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { estimatedProgressPercent } from "@/lib/video-display";
import { cn } from "@/lib/utils";

// Progress bar for a video being made. The provider reports no progress of
// its own, so the percentage is based on how long renders usually take
// (lib/video-display.ts expectedRenderSeconds) and how long this one has been
// running; it never passes 95% on its own.
//
// When the video is actually done (`done`), the finish plays in three steps
// (owner's spec, 2026-11-30):
//   1. fill:  the bar and number count up to 100% (FILL_MS);
//   2. hold:  the full bar stays for a moment (HOLD_MS);
//   3. ready: the bar gives way to a "Your video is ready" check (READY_MS).
// The page swaps to the finished video after all three (FINISH_MOMENT_MS).
export function EstimatedProgress({
  startedAt,
  expectedSeconds,
  done = false,
  tone = "default",
  className,
}: {
  // When the render started (ISO string).
  startedAt: string;
  expectedSeconds: number;
  done?: boolean;
  // "onDark" for the big dark player panel.
  tone?: "default" | "onDark";
  className?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (done) return;
    const t = window.setInterval(() => setNow(Date.now()), 2000);
    return () => window.clearInterval(t);
  }, [done]);

  const elapsed = (now - new Date(startedAt).getTime()) / 1000;
  const live = estimatedProgressPercent(elapsed, expectedSeconds);

  // The finish. The clock stops once done, so `live` stays at the last
  // estimate. State is only set from animation frames and timers, not the
  // effect body. With reduced motion the steps keep their timing but nothing
  // moves: the bar jumps to 100% and the check appears without the pop.
  const [finishPercent, setFinishPercent] = useState<number | null>(null);
  const [showReady, setShowReady] = useState(false);
  useEffect(() => {
    if (!done) return;
    const from = live;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    let frame = 0;
    let holdTimer = 0;
    const step = (t: number) => {
      const k = reduce ? 1 : Math.min(1, (t - start) / FILL_MS);
      const eased = 1 - (1 - k) ** 3;
      setFinishPercent(Math.round(from + (100 - from) * eased));
      if (k < 1) {
        frame = requestAnimationFrame(step);
      } else {
        // Hold the full bar until FILL_MS + HOLD_MS after the finish began
        // (with reduced motion the fill is instant, so the hold is longer).
        holdTimer = window.setTimeout(() => setShowReady(true), Math.max(0, FILL_MS + HOLD_MS - (performance.now() - start)));
      }
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(holdTimer);
    };
  }, [done, live]);

  const percent = done ? (finishPercent ?? live) : live;
  const full = done && percent >= 100;

  if (done && showReady) {
    return (
      // Same height as the bar and its label, so nothing around it moves; centred
      // in the dark player panel like the bar was.
      <div
        className={cn("flex h-[26px] items-center gap-2", tone === "onDark" && "justify-center", className)}
        role="status"
        aria-live="polite"
      >
        <span className="relative flex h-6 w-6 shrink-0 items-center justify-center">
          <span
            className="absolute inset-0 rounded-full bg-emerald-500/40 motion-safe:animate-ping motion-reduce:hidden"
            aria-hidden="true"
          />
          <span className="relative flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500 text-white motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:fade-in motion-safe:duration-300">
            <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
          </span>
        </span>
        <span
          className={cn(
            "text-sm font-semibold motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-1 motion-safe:duration-300",
            tone === "onDark" ? "text-emerald-300" : "text-emerald-700 dark:text-emerald-400",
          )}
        >
          Your video is ready
        </span>
      </div>
    );
  }

  return (
    <div className={cn("space-y-1", className)}>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={full ? "100 percent ready" : `About ${percent} percent ready`}
        aria-label="Video progress"
        className={cn("h-1.5 w-full overflow-hidden rounded-full", tone === "onDark" ? "bg-white/20" : "bg-muted")}
      >
        <div
          className={cn(
            "h-full rounded-full ease-out motion-reduce:transition-none",
            done ? "transition-[width] duration-100 ease-linear" : "transition-[width] duration-1000 ease-linear",
            full ? "bg-emerald-500" : tone === "onDark" ? "bg-white" : "bg-primary",
          )}
          style={{ width: `${percent}%` }}
        />
      </div>
      <p
        className={cn(
          "text-xs font-medium tabular-nums",
          full ? "text-emerald-600 dark:text-emerald-400" : tone === "onDark" ? "text-white/70" : "text-muted-foreground",
          full && tone === "onDark" && "text-emerald-300",
        )}
      >
        {full ? "100% ready" : `About ${percent}% ready`}
      </p>
    </div>
  );
}

// The finish timing (owner's spec, 2026-11-30): fill to 100% in 1.5 s, hold
// for 1 s, then show "Your video is ready" for 2 s before the page swaps to
// the video. Pages wait FINISH_MOMENT_MS after seeing the video complete.
const FILL_MS = 1500;
const HOLD_MS = 1000;
const READY_MS = 2000;
export const FINISH_MOMENT_MS = FILL_MS + HOLD_MS + READY_MS;
