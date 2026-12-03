"use client";

import { useRef, useState } from "react";
import { AlignVerticalJustifyEnd, Crop, Download, Loader2, Move, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { bottomCenterY, cropRect, MAX_ZOOM, MIN_ZOOM, type CropSettings, type CropShape } from "@/lib/video-crop";
import { cn } from "@/lib/utils";

// "Crop and download video": choose a shape, zoom in and drag the frame to
// the part you want to keep, then download a cropped copy. The frame drawn
// here uses the same maths as the ffmpeg crop (lib/video-crop.ts), so the copy
// matches the preview. The original video is never changed.

const SHAPE_OPTIONS: { value: CropShape; label: string }[] = [
  { value: "same", label: "Same shape" },
  { value: "9:16", label: "Vertical 9:16" },
  { value: "1:1", label: "Square 1:1" },
  { value: "16:9", label: "Landscape 16:9" },
];

type Phase =
  | { kind: "editing" }
  | { kind: "working"; message: string }
  | { kind: "done"; downloadUrl: string; fileName: string }
  | { kind: "error"; message: string };

const optionClass = (selected: boolean) =>
  cn(
    "rounded-md border px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
    selected ? "border-primary ring-2 ring-primary" : "border-border hover:border-primary/50",
  );

export function CropAndDownloadButton({
  videoId,
  videoUrl,
  captions,
  disabled = false,
}: {
  videoId: string;
  // The file being watched (with captions when they're shown).
  videoUrl: string;
  captions: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" disabled={disabled} onClick={() => setOpen(true)}>
        <Crop className="h-4 w-4" aria-hidden="true" />
        Crop and download
      </Button>
      {open && <CropDialog videoId={videoId} videoUrl={videoUrl} captions={captions} onClose={() => setOpen(false)} />}
    </>
  );
}

function CropDialog({
  videoId,
  videoUrl,
  captions,
  onClose,
}: {
  videoId: string;
  videoUrl: string;
  captions: boolean;
  onClose: () => void;
}) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [settings, setSettings] = useState<CropSettings>({ shape: "same", zoom: 1, centerX: 0.5, centerY: 0.5 });
  const [phase, setPhase] = useState<Phase>({ kind: "editing" });
  const boxRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const working = phase.kind === "working";
  const rect = size ? cropRect(size.width, size.height, settings) : null;
  // Same shape and no zoom means nothing would change.
  const unchanged = settings.shape === "same" && settings.zoom <= 1.001;

  function update(patch: Partial<CropSettings>) {
    setSettings((s) => ({ ...s, ...patch }));
    if (phase.kind === "done" || phase.kind === "error") setPhase({ kind: "editing" });
  }

  // Dragging: the frame's centre follows the pointer (clamped by cropRect).
  function moveTo(clientX: number, clientY: number) {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box) return;
    update({ centerX: (clientX - box.left) / box.width, centerY: (clientY - box.top) / box.height });
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const step = e.shiftKey ? 0.1 : 0.02;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = moves[e.key];
    if (!m || !size || !rect) return;
    e.preventDefault();
    const cx = (rect.x + rect.width / 2) / size.width;
    const cy = (rect.y + rect.height / 2) / size.height;
    update({ centerX: Math.min(1, Math.max(0, cx + m[0])), centerY: Math.min(1, Math.max(0, cy + m[1])) });
  }

  async function makeCopy() {
    setPhase({ kind: "working", message: "Starting..." });
    try {
      const res = await fetch(`/api/dashboard/videos/${videoId}/crop`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...settings, captions }),
      });
      if (!res.ok || !res.body) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        setPhase({ kind: "error", message: json.error ?? "We couldn't crop this video. Please try again." });
        return;
      }
      // Newline-separated progress events, ending with done or error.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffered = "";
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffered += decoder.decode(value, { stream: true });
        const lines = buffered.split("\n");
        buffered = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as { type: string; message?: string; downloadUrl?: string; fileName?: string };
          if (event.type === "progress") setPhase({ kind: "working", message: event.message ?? "Working..." });
          if (event.type === "done" && event.downloadUrl) {
            finished = true;
            setPhase({ kind: "done", downloadUrl: event.downloadUrl, fileName: event.fileName ?? "video-cropped.mp4" });
          }
          if (event.type === "error") {
            finished = true;
            setPhase({ kind: "error", message: event.message ?? "We couldn't crop this video. Please try again." });
          }
        }
      }
      if (!finished) setPhase({ kind: "error", message: "The connection dropped before the copy was ready. Please try again." });
    } catch {
      setPhase({ kind: "error", message: "We couldn't reach the server. Check your connection and try again." });
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !working) onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl" showCloseButton={!working}>
        <DialogHeader>
          <DialogTitle>Crop and download</DialogTitle>
          <DialogDescription>
            Choose a shape, zoom in and drag the frame to the part you want to keep. You get a copy to download; your video
            stays as it is.
          </DialogDescription>
        </DialogHeader>

        <div
          ref={boxRef}
          className="relative w-full touch-none select-none overflow-hidden rounded-lg bg-black"
          style={{ aspectRatio: size ? `${size.width} / ${size.height}` : "16 / 9" }}
          onPointerDown={(e) => {
            if (working) return;
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            moveTo(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (dragging.current) moveTo(e.clientX, e.clientY);
          }}
          onPointerUp={() => {
            dragging.current = false;
          }}
        >
          <video
            src={videoUrl}
            muted
            loop
            autoPlay
            playsInline
            preload="metadata"
            className="pointer-events-none h-full w-full"
            onLoadedMetadata={(e) => setSize({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })}
          />
          {size && rect && (
            <div
              role="button"
              tabIndex={0}
              aria-label={`Part of the video to keep, ${Math.round(((rect.x + rect.width / 2) / size.width) * 100)}% across and ${Math.round(((rect.y + rect.height / 2) / size.height) * 100)}% down. Drag it, or use the arrow keys to move it.`}
              onKeyDown={onKeyDown}
              className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/60"
              style={{
                left: `${(rect.x / size.width) * 100}%`,
                top: `${(rect.y / size.height) * 100}%`,
                width: `${(rect.width / size.width) * 100}%`,
                height: `${(rect.height / size.height) * 100}%`,
              }}
            >
              <Move className="absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 text-white/80 drop-shadow" aria-hidden="true" />
            </div>
          )}
          {!size && (
            <div className="absolute inset-0 flex items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-white/80 motion-reduce:animate-none" aria-hidden="true" />
              <span className="sr-only">Loading the video</span>
            </div>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <p className="text-xs font-medium" id="crop-shape">
              Shape
            </p>
            <div role="group" aria-labelledby="crop-shape" className="grid grid-cols-2 gap-2">
              {SHAPE_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  disabled={working}
                  aria-pressed={settings.shape === o.value}
                  onClick={() => update({ shape: o.value })}
                  className={optionClass(settings.shape === o.value)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="crop-zoom" className="flex justify-between text-xs font-medium">
                <span>Zoom</span>
                <span className="tabular-nums text-muted-foreground">{Math.round(settings.zoom * 100)}%</span>
              </label>
              <input
                id="crop-zoom"
                type="range"
                min={MIN_ZOOM * 100}
                max={MAX_ZOOM * 100}
                step={1}
                value={Math.round(settings.zoom * 100)}
                disabled={working}
                onChange={(e) => update({ zoom: Number(e.target.value) / 100 })}
                className="w-full accent-primary"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={working} onClick={() => update({ centerX: 0.5, centerY: 0.5 })}>
                Centre
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={working || !size}
                onClick={() => size && update({ centerY: bottomCenterY(size.width, size.height, settings) })}
              >
                <AlignVerticalJustifyEnd className="h-3.5 w-3.5" aria-hidden="true" />
                Keep the bottom
              </Button>
            </div>
          </div>
        </div>

        {phase.kind === "working" && (
          <div role="status" className="space-y-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="h-full w-1/3 animate-[crop-progress_1.4s_ease-in-out_infinite] rounded-full bg-primary motion-reduce:w-full motion-reduce:animate-none" />
            </div>
            <p className="text-xs text-muted-foreground">
              {phase.message} This usually takes under a minute. Keep this window open.
            </p>
          </div>
        )}
        {phase.kind === "error" && (
          <p role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-400">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {phase.message}
          </p>
        )}
        {phase.kind === "done" && (
          <p role="status" className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
            Your cropped copy is ready. The download link works for a day.
          </p>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" disabled={working} onClick={onClose}>
            {phase.kind === "done" ? "Close" : "Cancel"}
          </Button>
          {phase.kind === "done" ? (
            <Button asChild>
              <a href={phase.downloadUrl} download={phase.fileName}>
                <Download className="h-4 w-4" aria-hidden="true" />
                Download cropped video
              </a>
            </Button>
          ) : (
            <Button type="button" disabled={working || !size || unchanged} onClick={() => void makeCopy()}>
              {working ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Crop className="h-4 w-4" aria-hidden="true" />}
              {working ? "Making your copy..." : "Make cropped copy"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
