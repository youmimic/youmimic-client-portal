"use client";

import { useState } from "react";
import { useSession } from "next-auth/react";
import { SESSION_REFRESH } from "@/lib/auth/account-recheck";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";

export function ClientModeCard({ enabled }: { enabled: boolean }) {
  const { update } = useSession();
  const router = useRouter();
  const [checked, setChecked] = useState(enabled);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function onCheckedChange(next: boolean) {
    setChecked(next);
    setSaving(true);
    setError("");

    const res = await fetch("/api/dashboard/settings/client-mode", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    });

    if (!res.ok) {
      setChecked(!next);
      setError("Couldn't save that change. Please try again.");
      setSaving(false);
      return;
    }

    // update() with no argument is a plain GET that Auth.js doesn't treat as an
    // update, so the account wouldn't be re-read (see lib/auth/account-recheck.ts).
    await update(SESSION_REFRESH);
    // Re-render the server parts too, including the dashboard layout: its
    // sidebar shows the demo identity while presenting, and layouts are kept
    // as they are when moving between pages, so without this the old name
    // stayed until a full reload.
    router.refresh();
    setSaving(false);
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base font-semibold">Presentation</CardTitle>
        <CardDescription>
          Hides pricing and generation-time details so your dashboard looks exactly like what a
          customer sees — useful when presenting or pitching.
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-0">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={checked} disabled={saving} onCheckedChange={(v) => onCheckedChange(v === true)} />
          <span>Client mode</span>
        </label>
        {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      </CardContent>
    </Card>
  );
}
