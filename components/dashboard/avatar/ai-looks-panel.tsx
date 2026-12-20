"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles, Trash2, TriangleAlert, UserCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NewLookDialog, type FilmedLookOption } from "@/components/dashboard/avatar/new-look-dialog";
import type { LookPreset } from "@/lib/looks/presets";

export type AiLookItem = {
  id: string;
  name: string;
  status: string;
  previewUrl: string | null;
  prompt: string | null;
  generationError: string | null;
};

export type AiLookUsageView = {
  kept: number;
  keptLimit: number;
  madeThisPeriod: number;
  perMonth: number;
  resetsOn: string; // already formatted, e.g. "18 January"
};

const REFRESH_MS = 20000;

function isWorking(status: string) {
  return status !== "ready" && status !== "failed";
}

// A client's AI looks for one of their own avatars, and the way to add one.
// While any look is still being made, the page refreshes every 20 seconds;
// the avatars page re-checks each look's status with the provider on load.
export function AiLooksPanel({
  avatarId,
  avatarName,
  looks,
  usage,
  presets,
  filmedLooks,
}: {
  avatarId: string;
  avatarName: string;
  looks: AiLookItem[];
  usage: AiLookUsageView;
  presets: LookPreset[];
  filmedLooks: FilmedLookOption[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<AiLookItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const working = looks.some((l) => isWorking(l.status));
  useEffect(() => {
    if (!working) return;
    const t = window.setInterval(() => router.refresh(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [working, router]);

  if (usage.keptLimit === 0) return null;

  const keptFull = usage.kept >= usage.keptLimit;
  const monthFull = usage.madeThisPeriod >= usage.perMonth;
  const left = Math.max(0, usage.perMonth - usage.madeThisPeriod);
  const noFilmed = filmedLooks.length === 0;

  async function remove() {
    if (!removing) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/dashboard/avatars/${avatarId}/looks/${removing.id}`, { method: "DELETE" });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(json?.error ?? "We couldn't delete that look. Please try again.");
        return;
      }
      setRemoving(null);
      router.refresh();
    } catch {
      setError("We couldn't reach the portal. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-medium">AI looks</p>
          <p className="text-xs text-muted-foreground">
            {usage.kept} of {usage.keptLimit} kept · {left} of {usage.perMonth} left this month
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={keptFull || monthFull || noFilmed}
          onClick={() => setOpen(true)}
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          New look
        </Button>
      </div>

      {(keptFull || monthFull || noFilmed) && (
        <p className="text-xs text-muted-foreground">
          {noFilmed
            ? "New looks start from a filmed look, which isn't ready yet."
            : keptFull
              ? "Delete an AI look to make room for a new one."
              : `You can make more new looks from ${usage.resetsOn}.`}
        </p>
      )}

      {looks.length > 0 && (
        <ul className="space-y-1.5" aria-label={`AI looks for ${avatarName}`}>
          {looks.map((look) => (
            <li key={look.id} className="flex items-center gap-2">
              <span className="relative block h-9 w-9 shrink-0 overflow-hidden rounded-md bg-muted ring-1 ring-foreground/10">
                {look.previewUrl && look.status === "ready" ? (
                  <Image src={look.previewUrl} alt="" fill unoptimized className="object-cover" sizes="36px" />
                ) : isWorking(look.status) ? (
                  <Loader2 className="m-auto h-full w-4 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <UserCircle2 className="m-auto h-full w-5 text-muted-foreground/40" aria-hidden="true" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium" title={look.prompt ?? look.name}>
                  {look.name}
                </p>
                <p className="text-xs text-muted-foreground">
                  {look.status === "ready" ? (
                    "Ready to use"
                  ) : look.status === "failed" ? (
                    <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-300">
                      <TriangleAlert className="h-3 w-3" aria-hidden="true" />
                      Couldn&apos;t be made. Delete it and try another description.
                    </span>
                  ) : (
                    "Being made, usually a few minutes"
                  )}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete ${look.name}`}
                onClick={() => {
                  setError(null);
                  setRemoving(look);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <NewLookDialog
        open={open}
        onOpenChange={setOpen}
        avatarId={avatarId}
        avatarName={avatarName}
        presets={presets}
        filmedLooks={filmedLooks}
        onCreated={() => router.refresh()}
      />

      <Dialog open={removing !== null} onOpenChange={(o) => !o && !busy && setRemoving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {removing?.name}?</DialogTitle>
            <DialogDescription>
              It will no longer be available for new videos. Videos you&apos;ve already made with it aren&apos;t affected.
              Deleting frees a slot, but it doesn&apos;t give back this month&apos;s new-look count.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p className="text-sm text-red-700 dark:text-red-300" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}>
              {busy ? "Deleting..." : "Delete look"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
