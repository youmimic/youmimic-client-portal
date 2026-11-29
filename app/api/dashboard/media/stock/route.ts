import { NextResponse } from "next/server";
import { z } from "zod";
import { requireDashboardSession } from "@/lib/auth/api-guards";
import { checkRateLimit } from "@/lib/rate-limit";
import { BackgroundMediaError } from "@/lib/backgrounds/media";
import { importStock, pixabayConfigured, searchStock } from "@/lib/backgrounds/pixabay";

// Free stock backgrounds (Pixabay). GET searches (results cached 24 h, per
// Pixabay's rules); POST copies a picked item into the user's own background
// folder and returns it like an upload. See lib/backgrounds/pixabay.ts.
// Importing a 1080p video can take a while.
export const maxDuration = 120;

const searchSchema = z.object({
  kind: z.enum(["IMAGE", "VIDEO"]),
  q: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).max(20).default(1),
});

export async function GET(req: Request) {
  const guard = await requireDashboardSession({ requireEmailVerified: true });
  if (!guard.ok) return guard.response;
  if (!pixabayConfigured()) return NextResponse.json({ configured: false, items: [], hasMore: false });

  const url = new URL(req.url);
  const parsed = searchSchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 422 });

  const rateLimit = await checkRateLimit({ key: `stock-search:user:${guard.session.user.id}`, limit: 60, windowMs: 60 * 1000 });
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Too many searches. Wait a moment and try again." }, { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } });
  }

  try {
    return NextResponse.json({ configured: true, ...(await searchStock(parsed.data.kind, parsed.data.q, parsed.data.page)) });
  } catch (err) {
    if (err instanceof BackgroundMediaError) return NextResponse.json({ error: err.message }, { status: 502 });
    console.error("Stock search failed:", err);
    return NextResponse.json({ error: "Couldn't search free backgrounds. Please try again." }, { status: 500 });
  }
}

const importSchema = z.object({ kind: z.enum(["IMAGE", "VIDEO"]), id: z.string().regex(/^\d{1,12}$/) }).strict();

export async function POST(req: Request) {
  const guard = await requireDashboardSession({ requireEmailVerified: true });
  if (!guard.ok) return guard.response;
  if (!pixabayConfigured()) return NextResponse.json({ error: "Free backgrounds aren't set up yet." }, { status: 503 });

  const parsed = importSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Validation failed" }, { status: 422 });

  const userId = guard.session.user.id;
  const rateLimit = await checkRateLimit({ key: `stock-import:user:${userId}`, limit: 30, windowMs: 60 * 60 * 1000 });
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: "Too many backgrounds added. Please try again later." }, { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } });
  }

  try {
    return NextResponse.json(await importStock(userId, parsed.data.kind, parsed.data.id));
  } catch (err) {
    if (err instanceof BackgroundMediaError) return NextResponse.json({ error: err.message }, { status: 422 });
    console.error("Stock import failed:", err);
    return NextResponse.json({ error: "Couldn't add that background. Please try again." }, { status: 500 });
  }
}
