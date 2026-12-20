import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/projects/http";
import { deleteAiLook } from "@/lib/looks/ai-looks";
import { lookErrorResponse } from "@/lib/looks/http";

// A client deletes one of their own AI looks, freeing a slot.
export async function DELETE(_req: Request, { params }: { params: Promise<{ avatarId: string; lookId: string }> }) {
  const userId = await requireUserId();
  if (userId instanceof NextResponse) return userId;

  const { avatarId, lookId } = await params;
  try {
    await deleteAiLook(userId, avatarId, lookId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return lookErrorResponse(err);
  }
}
