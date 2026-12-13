import { NextResponse } from "next/server";
import { recordActualCosts } from "@/lib/heygen/actual-cost";

// Cron-triggered hourly, on the hour (vercel.json; kept hourly so the Neon
// database can sleep). Records what HeyGen actually
// charged for finished videos (lib/heygen/actual-cost.ts). Vercel invokes
// crons with GET plus "Authorization: Bearer <CRON_SECRET>"; POST is kept for
// manual authenticated calls.
export const maxDuration = 300;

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
    return NextResponse.json(await recordActualCosts());
  } catch (err) {
    console.error("Recording actual video costs failed:", err);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
