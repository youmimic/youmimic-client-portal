"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { VideoEngine } from "@/app/generated/prisma/enums";
import type { HeyGenEngine } from "@/lib/heygen";
import { ENGINE_RATE_USD_PER_SECOND } from "@/lib/heygen/pricing";
import { ENGINE_LABEL } from "@/lib/video-display";

type EngineOption = { value: HeyGenEngine; description: string };

// The three tiers most people choose from. Pro and Ultra are Avatar 6
// (Turbo and full) since 2026-12-05.
const MAIN_OPTIONS: EngineOption[] = [
  { value: "avatar_iii", description: "Lower cost" },
  { value: "avatar_6_turbo", description: "Natural motion, quicker to render" },
  { value: "avatar_6", description: "Our most lifelike avatar" },
];

// The earlier Pro and Ultra engines (Avatar IV and V), kept for anyone who
// prefers them. Classic Ultra is the only one that uses a scene's motion
// description in projects.
const MORE_OPTIONS: EngineOption[] = [
  { value: "avatar_iv", description: "The earlier Pro model" },
  { value: "avatar_v", description: "The earlier Ultra model" },
];

const toEnum = (value: HeyGenEngine) => value.toUpperCase() as VideoEngine;

// Cost is shown only to admins and super admins (canViewCost).
function costPerSecond(value: HeyGenEngine): string {
  return `$${ENGINE_RATE_USD_PER_SECOND[toEnum(value)].toFixed(3)}/sec`;
}

export function EnginePicker({
  value,
  onChange,
  canViewCost,
}: {
  value: HeyGenEngine;
  onChange: (value: HeyGenEngine) => void;
  canViewCost: boolean;
}) {
  const classicSelected = MORE_OPTIONS.some((o) => o.value === value);
  const [moreOpen, setMoreOpen] = useState(classicSelected);
  const showMore = moreOpen || classicSelected;

  const renderOption = (opt: EngineOption) => {
    const selected = opt.value === value;
    return (
      <button
        key={opt.value}
        type="button"
        onClick={() => onChange(opt.value)}
        aria-pressed={selected}
        className={`rounded-md border p-3 text-left transition-colors ${
          selected ? "border-primary ring-2 ring-primary" : "border-border hover:border-primary/50"
        }`}
      >
        <p className="text-sm font-medium">{ENGINE_LABEL[toEnum(opt.value)]}</p>
        <p className="text-xs text-muted-foreground">
          {opt.description}
          {canViewCost ? ` · ${costPerSecond(opt.value)}` : ""}
        </p>
      </button>
    );
  };

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Choose a quality</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{MAIN_OPTIONS.map(renderOption)}</div>
      {!classicSelected && (
        <button
          type="button"
          onClick={() => setMoreOpen((open) => !open)}
          aria-expanded={showMore}
          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {showMore ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          More options
        </button>
      )}
      {showMore && <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{MORE_OPTIONS.map(renderOption)}</div>}
    </div>
  );
}
