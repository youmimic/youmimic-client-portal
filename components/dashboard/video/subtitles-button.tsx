"use client";

import { useEffect, useState } from "react";
import { Captions } from "lucide-react";
import { Button } from "@/components/ui/button";

// "Subtitles (.srt)": shown only when the video has a subtitle file (newer
// videos always do; older ones only when captions were on). The file is
// fetched fresh from HeyGen on each download (app/api/dashboard/videos/[id]/
// subtitles).
export function SubtitlesButton({ videoId }: { videoId: string }) {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/dashboard/videos/${videoId}/subtitles?check=1`)
      .then((res) => (res.ok ? res.json() : { available: false }))
      .then((json: { available?: boolean }) => {
        if (!cancelled) setAvailable(json.available === true);
      })
      .catch(() => {
        // No button is the safe fallback.
      });
    return () => {
      cancelled = true;
    };
  }, [videoId]);

  if (!available) return null;
  return (
    <Button asChild variant="outline">
      <a href={`/api/dashboard/videos/${videoId}/subtitles`} download>
        <Captions className="h-4 w-4" aria-hidden="true" />
        Subtitles (.srt)
      </a>
    </Button>
  );
}
