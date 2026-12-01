import { NextResponse } from "next/server";
import { processOverlayRenders } from "@/lib/projects/overlay/render";

// Cron-triggered every minute (vercel.json; Vercel Pro). Moves avatar-on-
// slides videos along (lib/projects/overlay/render.ts): checks scene clips,
// starts queued ones, composes when all are ready, and collects finished
// HyperFrames renders. The clip webhook does the same straight away; this is
// the backstop, and the only thing that checks the HyperFrames render.
// Vercel invokes crons with GET plus "Authorization: Bearer <CRON_SECRET>";
// POST is kept for manual authenticated calls.
export const maxDuration = 800;

export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}

async function run(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || req.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await processOverlayRenders());
  } catch (err) {
    console.error("Overlay render run failed:", err);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
