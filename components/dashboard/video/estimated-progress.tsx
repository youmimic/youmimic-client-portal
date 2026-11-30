"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { estimatedProgressPercent } from "@/lib/video-display";
import { cn } from "@/lib/utils";

// Progress bar for a video being made. The provider reports no progress of
// its own, so the percentage is based on how long renders usually take
// (lib/video-display.ts expectedRenderSeconds) and how long this one has been
// running; it never passes 95% on its own. When the video is actually done,
// `done` counts the number up to 100% with the bar (FILL_MS), then shows a
// "Ready" tick until the page swaps to the finished video (FINISH_MOMENT_MS).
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

  // Finishing: count from the current estimate to 100 over FILL_MS (eased),
  // instantly with reduced motion. The clock stops once done, so `live` stays
  // at the last estimate. Set from animation frames, not the effect body.
  const [finishPercent, setFinishPercent] = useState<number | null>(null);
  useEffect(() => {
    if (!done) return;
    const from = live;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    let frame = 0;
    const step = (t: number) => {
      const k = reduce ? 1 : Math.min(1, (t - start) / FILL_MS);
      const eased = 1 - (1 - k) ** 3;
      setFinishPercent(Math.round(from + (100 - from) * eased));
      if (k < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [done, live]);

  const percent = done ? (finishPercent ?? live) : live;
  const ready = done && percent >= 100;
  const label = ready ? "Ready" : `About ${percent}% ready`;

  return (
    <div className={cn("space-y-1", className)}>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={ready ? "Ready" : `About ${percent} percent ready`}
        aria-label="Video progress"
        className={cn("h-1.5 w-full overflow-hidden rounded-full", tone === "onDark" ? "bg-white/20" : "bg-muted")}
      >
        <div
          className={cn(
            "h-full rounded-full ease-out motion-reduce:transition-none",
            done ? "transition-[width] duration-100 ease-linear" : "transition-[width] duration-1000 ease-linear",
            ready ? "bg-emerald-500" : tone === "onDark" ? "bg-white" : "bg-primary",
          )}
          style={{ width: `${percent}%` }}
        />
      </div>
      <p
        className={cn(
          "flex items-center gap-1 text-xs font-medium tabular-nums",
          ready ? "text-emerald-600 dark:text-emerald-400" : tone === "onDark" ? "text-white/70" : "text-muted-foreground",
          ready && tone === "onDark" && "text-emerald-300",
        )}
        aria-live={ready ? "polite" : undefined}
      >
        {ready && <Check className="h-3.5 w-3.5 motion-safe:animate-in motion-safe:zoom-in-50" aria-hidden="true" />}
        {label}
      </p>
    </div>
  );
}

// The finish: the number and bar count up to 100% over FILL_MS, then "Ready"
// holds until FINISH_MOMENT_MS, when the page swaps to the video (owner asked
// for 5 s on 2026-11-30, as 1.2 s was too quick to notice).
const FILL_MS = 1500;
export const FINISH_MOMENT_MS = 5000;
