import { NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth/api-guards";
import { CROP_SHAPES, MAX_ZOOM, MIN_ZOOM } from "@/lib/video-crop";
import { CropError, makeCroppedVideo } from "@/lib/video-crop-server";

// "Crop and download video": makes a cropped copy of a finished video (kept
// for a day) and answers with its download link. Takes up to a few minutes,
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
