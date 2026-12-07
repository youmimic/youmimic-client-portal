import { NextResponse } from "next/server";
import { requireDashboardSession } from "@/lib/auth/api-guards";
import { hasSubtitles, subtitleFile } from "@/lib/heygen/subtitles";

// The video's subtitle file (.srt).
//   GET ?check=1 -> { available: boolean }  (whether to show the button)
//   GET          -> the .srt as a download, or 404 when there's none
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireDashboardSession({ requireEmailVerified: true });
  if (!guard.ok) return guard.response;
  const userId = guard.session.user.id;
  const { id } = await params;

  if (new URL(req.url).searchParams.get("check") === "1") {
    return NextResponse.json({ available: await hasSubtitles(userId, id) });
  }

  const file = await subtitleFile(userId, id);
  if (!file) return NextResponse.json({ error: "This video doesn't have a subtitle file." }, { status: 404 });
  return new Response(file.srt, {
    headers: {
      "Content-Type": "application/x-subrip; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
