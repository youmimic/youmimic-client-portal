"use client";

import { Mic, UserCircle2, UserSquare2 } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  bubbleBox,
  isOverlayAspectRatio,
  OVERLAY_POSITIONS,
  type OverlayPosition,
  type OverlaySize,
} from "@/lib/projects/overlay/composition";
import type { SceneAvatarDisplayValue } from "@/lib/projects/rules";
import { cn } from "@/lib/utils";

// Controls and preview for "avatar on slides" (lib/projects/overlay/): the
// project-wide setting, each slide's own override, and the circle drawn over
// the slide preview in the same place the render will put it.

export const POSITION_LABEL: Record<OverlayPosition, string> = {
  TOP_LEFT: "Top left",
  TOP_CENTER: "Top centre",
  TOP_RIGHT: "Top right",
  CENTER_LEFT: "Middle left",
  CENTER: "Centre",
  CENTER_RIGHT: "Middle right",
  BOTTOM_LEFT: "Bottom left",
  BOTTOM_CENTER: "Bottom centre",
  BOTTOM_RIGHT: "Bottom right",
};

export const SIZE_LABEL: Record<OverlaySize, string> = { SMALL: "Small", MEDIUM: "Medium", LARGE: "Large" };
const SIZES: OverlaySize[] = ["SMALL", "MEDIUM", "LARGE"];

const optionClass = (selected: boolean) =>
  cn(
    "rounded-md border px-2 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
    selected ? "border-primary ring-2 ring-primary" : "border-border hover:border-primary/50",
  );

// Nine spots as a little 3 x 3 board, each a button with its own name.
export function PositionGrid({
  value,
  disabled,
  labelledBy,
  onChange,
}: {
  value: OverlayPosition | null;
  disabled: boolean;
  labelledBy: string;
  onChange: (position: OverlayPosition) => void;
}) {
  return (
    <div role="group" aria-labelledby={labelledBy} className="grid w-40 grid-cols-3 gap-1.5">
      {OVERLAY_POSITIONS.map((p) => {
        const selected = value === p;
        return (
          <button
            key={p}
            type="button"
            disabled={disabled}
            aria-pressed={selected}
            aria-label={POSITION_LABEL[p]}
            title={POSITION_LABEL[p]}
            onClick={() => onChange(p)}
            className={cn(
              "flex aspect-video items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
              selected ? "border-primary bg-primary/10 ring-2 ring-primary" : "border-border hover:border-primary/50",
            )}
          >
            <span className={cn("h-2.5 w-2.5 rounded-full", selected ? "bg-primary" : "bg-muted-foreground/40")} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

export function SizePicker({
  value,
  disabled,
  labelledBy,
  onChange,
}: {
  value: OverlaySize | null;
  disabled: boolean;
  labelledBy: string;
  onChange: (size: OverlaySize) => void;
}) {
  return (
    <div role="group" aria-labelledby={labelledBy} className="grid grid-cols-3 gap-2">
      {SIZES.map((s) => (
        <button
          key={s}
          type="button"
          disabled={disabled}
          aria-pressed={value === s}
          onClick={() => onChange(s)}
          className={optionClass(value === s)}
        >
          {SIZE_LABEL[s]}
        </button>
      ))}
    </div>
  );
}

// Project settings: the switch, and where the circle goes by default.
export function ProjectAvatarOverlaySettings({
  enabled,
  position,
  size,
  disabled,
  onChange,
}: {
  enabled: boolean;
  position: OverlayPosition;
  size: OverlaySize;
  disabled: boolean;
  onChange: (patch: { enabled?: boolean; position?: OverlayPosition; size?: OverlaySize }) => void;
}) {
  return (
    <div className="space-y-3">
      <label className="group/field flex items-start gap-2.5 text-sm">
        <Checkbox checked={enabled} disabled={disabled} onCheckedChange={(checked) => onChange({ enabled: checked === true })} />
        <span>
          <span className="block font-medium">Show the avatar on slides</span>
          <span className="block text-xs text-muted-foreground">
            Slides fill the screen and your avatar talks from a circle. You can move it, hide it or show the avatar full
            screen on any slide.
          </span>
        </span>
      </label>
      {enabled && (
        <div className="space-y-3 pl-7">
          <div className="space-y-1.5">
            <p className="text-xs font-medium" id="project-overlay-position">
              Where the circle sits: {POSITION_LABEL[position]}
            </p>
            <PositionGrid
              value={position}
              disabled={disabled}
              labelledBy="project-overlay-position"
              onChange={(p) => onChange({ position: p })}
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium" id="project-overlay-size">
              Size
            </p>
            <SizePicker value={size} disabled={disabled} labelledBy="project-overlay-size" onChange={(s) => onChange({ size: s })} />
          </div>
          <p className="text-xs text-muted-foreground">
            The circle covers that part of each slide, so pick a spot that&apos;s usually empty. Captions aren&apos;t
            available with this on.
          </p>
        </div>
      )}
    </div>
  );
}

const DISPLAY_OPTIONS: { value: SceneAvatarDisplayValue; label: string; icon: typeof UserCircle2; hint: string }[] = [
  { value: "BUBBLE", label: "In a circle", icon: UserCircle2, hint: "Your avatar talks from a circle on the slide." },
  { value: "HIDDEN", label: "Voice only", icon: Mic, hint: "The slide fills the screen and only the avatar's voice is heard." },
  { value: "FULL_SCREEN", label: "Full screen", icon: UserSquare2, hint: "Your avatar fills the screen instead of the slide." },
];

// One slide's own setting. Position and size fall back to the project's
// until the user picks something for this slide.
export function SlideAvatarSettings({
  display,
  position,
  size,
  projectPosition,
  projectSize,
  disabled,
  onChange,
}: {
  display: SceneAvatarDisplayValue;
  position: OverlayPosition | null;
  size: OverlaySize | null;
  projectPosition: OverlayPosition;
  projectSize: OverlaySize;
  disabled: boolean;
  onChange: (patch: {
    avatarDisplay?: SceneAvatarDisplayValue;
    avatarPosition?: OverlayPosition | null;
    avatarSize?: OverlaySize | null;
  }) => void;
}) {
  const active = DISPLAY_OPTIONS.find((o) => o.value === display) ?? DISPLAY_OPTIONS[0];
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="space-y-1.5">
        <p className="text-sm font-medium" id="slide-avatar-display">
          Avatar on this slide
        </p>
        <div role="group" aria-labelledby="slide-avatar-display" className="grid grid-cols-3 gap-2">
          {DISPLAY_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              disabled={disabled}
              aria-pressed={display === o.value}
              onClick={() => onChange({ avatarDisplay: o.value })}
              className={cn(optionClass(display === o.value), "flex flex-col items-center gap-1")}
            >
              <o.icon className="h-4 w-4" aria-hidden="true" />
              {o.label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{active.hint}</p>
      </div>

      {display === "BUBBLE" && (
        <>
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xs font-medium" id="slide-avatar-position">
                Position: {POSITION_LABEL[position ?? projectPosition]}
                {position === null && <span className="font-normal text-muted-foreground"> (project setting)</span>}
              </p>
              {position !== null && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange({ avatarPosition: null })}
                  className="text-xs text-primary underline-offset-2 hover:underline disabled:opacity-50"
                >
                  Use the project setting
                </button>
              )}
            </div>
            <PositionGrid
              value={position ?? projectPosition}
              disabled={disabled}
              labelledBy="slide-avatar-position"
              onChange={(p) => onChange({ avatarPosition: p })}
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xs font-medium" id="slide-avatar-size">
                Size: {SIZE_LABEL[size ?? projectSize]}
                {size === null && <span className="font-normal text-muted-foreground"> (project setting)</span>}
              </p>
              {size !== null && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChange({ avatarSize: null })}
                  className="text-xs text-primary underline-offset-2 hover:underline disabled:opacity-50"
                >
                  Use the project setting
                </button>
              )}
            </div>
            <SizePicker value={size ?? projectSize} disabled={disabled} labelledBy="slide-avatar-size" onChange={(s) => onChange({ avatarSize: s })} />
          </div>
        </>
      )}
    </div>
  );
}

// Drawn over the slide preview (which already has the video's shape), in the
// same spot and size the render uses (bubbleBox), so what you see is what
// you get.
export function SlideAvatarPreview({
  aspectRatio,
  display,
  position,
  size,
  photoUrl,
}: {
  aspectRatio: string;
  display: SceneAvatarDisplayValue;
  position: OverlayPosition;
  size: OverlaySize;
  photoUrl: string | null;
}) {
  if (!isOverlayAspectRatio(aspectRatio)) return null;
  const photo = photoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- avatar look preview from the provider or Blob
    <img src={photoUrl} alt="" className="h-full w-full object-cover object-[50%_30%]" />
  ) : (
    <UserCircle2 className="h-1/2 w-1/2 text-muted-foreground" aria-hidden="true" />
  );

  if (display === "FULL_SCREEN") {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-muted">
        {photo}
        <span className="absolute bottom-2 left-2 rounded bg-background/90 px-2 py-0.5 text-xs font-medium shadow">
          Avatar full screen on this slide
        </span>
      </div>
    );
  }
  if (display === "HIDDEN") {
    return (
      <span className="absolute bottom-2 left-2 flex items-center gap-1 rounded bg-background/90 px-2 py-0.5 text-xs font-medium shadow">
        <Mic className="h-3 w-3" aria-hidden="true" />
        Voice only
      </span>
    );
  }

  const box = bubbleBox(aspectRatio, position, size);
  return (
    <div
      aria-hidden="true"
      className="absolute flex items-center justify-center overflow-hidden rounded-full border-[3px] border-white bg-muted shadow-lg"
      style={{
        left: `${(box.left / box.width) * 100}%`,
        top: `${(box.top / box.height) * 100}%`,
        width: `${(box.diameter / box.width) * 100}%`,
        aspectRatio: "1 / 1",
      }}
    >
      {photo}
    </div>
  );
}
