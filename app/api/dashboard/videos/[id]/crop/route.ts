import { NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth/api-guards";
import { CROP_SHAPES, MAX_ZOOM, MIN_ZOOM } from "@/lib/video-crop";
import { CropError, deleteCroppedVideo, listCroppedVideos, makeCroppedVideo } from "@/lib/video-crop-server";

// "Crop and download video":
//   GET    -> { crops } this video's copies from the last day (newest first)
//   DELETE -> ?crop=<id> removes one copy early
//   POST   -> makes a cropped copy of a finished video (kept for a day) and
//             answers with it. Takes up to a few minutes,
// so progress is streamed as newline-separated JSON events, ending with
// { type: "done", downloadUrl, fileName } or { type: "error", message }.
export const maxDuration = 800;

const bodySchema = z
  .object({
    shape: z.enum(CROP_SHAPES),
    zoom: z.number().min(MIN_ZOOM).max(MAX_ZOOM),
    centerX: z.number().min(0).max(1),
    centerY: z.number().min(0).max(1),
    captions: z.boolean().optional(),
  })
  .strict();

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireDashboardSession({ requireEmailVerified: true });
  if (!guard.ok) return guard.response;
  const userId = guard.session.user.id;
  const { id } = await params;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 422 });
  const { captions = false, ...settings } = parsed.data;

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      const send = (event: Record<string, unknown>) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          // The person closed the dialog; the work still finishes.
        }
      };
      try {
        const result = await makeCroppedVideo({
          userId,
          videoId: id,
          settings,
          captions,
          onProgress: (message) => send({ type: "progress", message }),
        });
        send({ type: "done", ...result });
      } catch (err) {
        if (!(err instanceof CropError)) console.error(`Cropping video ${id} failed:`, err);
        send({ type: "error", message: err instanceof CropError ? err.message : "We couldn't crop this video. Please try again." });
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      }
    },
  });

  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } });
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireDashboardSession({ requireEmailVerified: true });
  if (!guard.ok) return guard.response;
  const { id } = await params;
  try {
    return NextResponse.json({ crops: await listCroppedVideos(guard.session.user.id, id) });
  } catch (err) {
    if (err instanceof CropError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error(`Listing cropped copies of ${id} failed:`, err);
    return NextResponse.json({ error: "We couldn't load your copies." }, { status: 500 });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireDashboardSession({ requireEmailVerified: true });
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const cropId = new URL(req.url).searchParams.get("crop") ?? "";
  try {
    await deleteCroppedVideo(guard.session.user.id, id, cropId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof CropError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error(`Deleting cropped copy ${cropId} of ${id} failed:`, err);
    return NextResponse.json({ error: "We couldn't delete that copy." }, { status: 500 });
  }
}
