import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarDays, UserCircle2, Video } from "lucide-react";
import { auth } from "@/auth";
import prisma from "@/lib/prisma";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AvatarGallery, type GalleryAvatar } from "@/components/dashboard/avatar/avatar-gallery";
import { syncAvatarFromHeyGen, syncAvatarLookFromHeyGen, rollupAvatarDisplay } from "@/lib/heygen/sync";
import { ownAvatarWhere } from "@/lib/avatar-access";
import { aiLooksEnabledFor, aiLookUsageFor, formatResetDate, type AiLookUsage } from "@/lib/looks/ai-looks";
import { visiblePresets } from "@/lib/looks/presets";

export const metadata = {
  title: "Avatars | YouMimic Portal",
};

async function fetchAvatars(userId: string) {
  return prisma.avatar.findMany({
    where: ownAvatarWhere(userId),
    include: {
      enterprise: { select: { name: true } },
      looks: {
        orderBy: { name: "asc" },
        select: {
          id: true,
          heygenLookId: true,
          name: true,
          status: true,
          previewUrl: true,
          videoUrl: true,
          source: true,
          prompt: true,
          generationError: true,
        },
      },
      _count: { select: { generatedVideos: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

// Admin-managed avatars (/admin/avatars) usable by every signed-in user —
// never excludes the admin account that owns the row (see ownAvatarWhere):
// a public avatar is never "one of your own avatars", even for its owner.
async function fetchPublicAvatars() {
  return prisma.avatar.findMany({
    where: { isPublic: true },
    include: {
      enterprise: { select: { name: true } },
      looks: {
        orderBy: { name: "asc" },
        select: {
          id: true,
          heygenLookId: true,
          name: true,
          status: true,
          previewUrl: true,
          videoUrl: true,
          source: true,
          prompt: true,
          generationError: true,
        },
      },
      _count: { select: { generatedVideos: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

type AvatarRow = Awaited<ReturnType<typeof fetchAvatars>>[number];

function toGalleryAvatar(avatar: AvatarRow, aiUsage?: AiLookUsage): GalleryAvatar {
  const hasLooks = avatar.looks.length > 0;
  const rollup = hasLooks ? rollupAvatarDisplay(avatar.looks) : null;
  const status = rollup?.status ?? avatar.status;
  return {
    id: avatar.id,
    name: avatar.name,
    enterpriseName: avatar.enterprise?.name ?? null,
    createdAt: avatar.createdAt.toISOString(),
    status,
    previewUrl: rollup?.previewUrl ?? avatar.previewUrl,
    introVideoUrl: rollup?.videoUrl ?? avatar.videoUrl,
    usable: hasLooks ? status === "ready" : status.toLowerCase() === "ready" && !!avatar.heygenAvatarId,
    looks: avatar.looks.map((l) => ({
      id: l.id,
      name: l.name,
      status: l.status,
      previewUrl: l.previewUrl,
      videoUrl: l.videoUrl,
      source: l.source,
      prompt: l.prompt,
      generationError: l.generationError,
    })),
    videoCount: avatar._count.generatedVideos,
    aiLookUsage: aiUsage
      ? {
          kept: aiUsage.kept,
          keptLimit: aiUsage.limits.kept,
          madeThisPeriod: aiUsage.madeThisPeriod,
          perMonth: aiUsage.limits.perMonth,
          resetsOn: formatResetDate(aiUsage.resetsAt),
        }
      : undefined,
  };
}

// Best-effort live refresh: for every avatar with looks, sync each look; for
// legacy avatars with no looks, sync the avatar itself directly. Uses
// Promise.allSettled so one slow/failing HeyGen call (network issue, look
// deleted upstream, etc.) never blocks or breaks the rest of the page — on
// failure the row simply falls back to whatever was already in the DB.
async function withLiveHeyGenStatus(avatars: AvatarRow[]): Promise<AvatarRow[]> {
  const allLooks = avatars.flatMap((a) => a.looks.map((l) => ({ avatarId: a.id, look: l })));
  const legacySyncable = avatars.filter((a) => a.looks.length === 0 && a.heygenAvatarId);

  const [lookResults, legacyResults] = await Promise.all([
    Promise.allSettled(allLooks.map(({ look }) => syncAvatarLookFromHeyGen(look.id, look.heygenLookId))),
    Promise.allSettled(legacySyncable.map((a) => syncAvatarFromHeyGen(a.id, a.heygenAvatarId as string))),
  ]);

  const lookResultById = new Map(allLooks.map(({ look }, i) => [look.id, lookResults[i]] as const));
  const legacyResultById = new Map(legacySyncable.map((a, i) => [a.id, legacyResults[i]] as const));

  return avatars.map((avatar) => {
    if (avatar.looks.length > 0) {
      const looks = avatar.looks.map((look) => {
        const result = lookResultById.get(look.id);
        if (!result || result.status !== "fulfilled" || !result.value.ok) return look;
        const { status, previewUrl, videoUrl } = result.value;
        return {
          ...look,
          status: status ?? look.status,
          previewUrl: previewUrl ?? look.previewUrl,
          videoUrl: videoUrl ?? look.videoUrl,
        };
      });
      return { ...avatar, looks };
    }

    const result = legacyResultById.get(avatar.id);
    if (!result || result.status !== "fulfilled" || !result.value.ok) return avatar;
    const { status, previewUrl, videoUrl } = result.value;
    return {
      ...avatar,
      status: status ?? avatar.status,
      previewUrl: previewUrl ?? avatar.previewUrl,
      videoUrl: videoUrl ?? avatar.videoUrl,
    };
  });
}

export default async function AvatarsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const [dbAvatars, dbPublicAvatars, aiLooksOn] = await Promise.all([
    fetchAvatars(session.user.id),
    fetchPublicAvatars(),
    aiLooksEnabledFor(session.user.id),
  ]);
  const liveAvatars = await withLiveHeyGenStatus(dbAvatars);
  // Counted after the live sync, so a look that just failed already frees
  // its slot.
  const aiUsage = aiLooksOn ? await aiLookUsageFor(session.user.id, liveAvatars.map((a) => a.id)) : {};
  const avatars = liveAvatars.map((a) => toGalleryAvatar(a, aiUsage[a.id]));
  const lookPresets = aiLooksOn ? visiblePresets() : undefined;
  // Shared avatars show their photo and looks only, no intro clips (owner's
  // call, 2026-11-26). The clip links are dropped here so they never reach
  // the page at all, rather than only being hidden.
  const publicAvatars = (await withLiveHeyGenStatus(dbPublicAvatars)).map((a) => toGalleryAvatar(a)).map((a) => ({
    ...a,
    introVideoUrl: null,
    looks: a.looks.map((l) => ({ ...l, videoUrl: null })),
  }));
  const ready = avatars.filter((a) => a.usable);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Avatars</h1>
          <p className="text-muted-foreground">
            {avatars.length === 0
              ? "Your AI avatars will appear here."
              : `${avatars.length} ${avatars.length === 1 ? "avatar" : "avatars"}, ${ready.length} ready to use. Pick one to start a video.`}
          </p>
        </div>
        {ready.length === 1 && (
          <Button asChild>
            <Link href={`/dashboard/avatars/${ready[0].id}/studio`}>
              <Video className="h-4 w-4" aria-hidden="true" />
              Create a video
            </Link>
          </Button>
        )}
      </div>

      {avatars.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-4 py-10">
            <UserCircle2 className="h-10 w-10 text-muted-foreground/50" aria-hidden="true" />
            <div>
              <p className="text-base font-medium">No avatars yet</p>
              <p className="mt-1 max-w-md text-sm text-muted-foreground">
                Avatars are created by our team from a capture session. Once yours has been set up, it will show up
                here and you can start making videos straight away.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/dashboard/bookings">
                <CalendarDays className="h-4 w-4" aria-hidden="true" />
                Book a capture session
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <AvatarGallery avatars={avatars} lookPresets={lookPresets} />
      )}

      {publicAvatars.length > 0 && (
        <div id="shared-avatars" className="space-y-3 scroll-mt-20">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">Shared avatars</h2>
            <p className="text-sm text-muted-foreground">
              Available to every user — a good way to make a video while your own avatar isn&apos;t ready yet.
            </p>
          </div>
          <AvatarGallery avatars={publicAvatars} introVideos={false} />
        </div>
      )}
    </div>
  );
}
