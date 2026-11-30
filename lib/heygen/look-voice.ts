import prisma from "@/lib/prisma";
import { getHeyGenAvatarLook } from "@/lib/heygen";

// The voice a look speaks with when nobody picked one. Some looks (photo
// avatars especially) come back from the provider with no default voice,
// even though another look of the same avatar has one. That voice belongs
// to the same person, so it is borrowed automatically instead of failing
// with "no default voice".
//
// Provider errors are passed on (callers already report them); only a
// missing voice falls through to the other looks.
export async function siblingLookVoice(heygenLookId: string): Promise<string | null> {
  const sibling = await prisma.avatarLook.findFirst({
    where: {
      avatar: { looks: { some: { heygenLookId } } },
      heygenLookId: { not: heygenLookId },
      defaultVoiceId: { not: null },
    },
    orderBy: { name: "asc" },
    select: { defaultVoiceId: true },
  });
  return sibling?.defaultVoiceId ?? null;
}

export async function defaultVoiceForLook(heygenLookId: string): Promise<string | null> {
  const look = await getHeyGenAvatarLook(heygenLookId);
  return look.default_voice_id ?? (await siblingLookVoice(heygenLookId));
}
