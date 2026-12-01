import prisma from "@/lib/prisma";
import { getSetting } from "@/lib/settings";

// Who may use avatar on slides right now: everyone once the "avatar on
// slides for clients" launch switch is on; until then, admins only (same
// pattern as backgrounds, lib/backgrounds/access.ts). Checked when turning it
// on and when generating, and used to hide the option in the editor.
export async function avatarOverlayEnabledFor(userId: string): Promise<boolean> {
  if (await getSetting("avatarOnSlidesForClients")) return true;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { adminRole: true } });
  return !!user?.adminRole;
}
