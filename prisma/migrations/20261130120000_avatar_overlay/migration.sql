-- CreateEnum
CREATE TYPE "AvatarOverlayPosition" AS ENUM ('TOP_LEFT', 'TOP_CENTER', 'TOP_RIGHT', 'CENTER_LEFT', 'CENTER', 'CENTER_RIGHT', 'BOTTOM_LEFT', 'BOTTOM_CENTER', 'BOTTOM_RIGHT');

-- CreateEnum
CREATE TYPE "SceneAvatarDisplay" AS ENUM ('BUBBLE', 'HIDDEN', 'FULL_SCREEN');

-- CreateEnum
CREATE TYPE "AvatarOverlaySize" AS ENUM ('SMALL', 'MEDIUM', 'LARGE');

-- CreateEnum
CREATE TYPE "OverlayClipStatus" AS ENUM ('QUEUED', 'RENDERING', 'READY', 'FAILED');

-- AlterTable
ALTER TABLE "generated_videos" ADD COLUMN     "composeStartedAt" TIMESTAMP(3),
ADD COLUMN     "hyperframesRenderId" TEXT,
ADD COLUMN     "overlayLayout" JSONB;

-- AlterTable
ALTER TABLE "video_projects" ADD COLUMN     "avatarOverlay" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "avatarOverlayPosition" "AvatarOverlayPosition" NOT NULL DEFAULT 'BOTTOM_RIGHT',
ADD COLUMN     "avatarOverlaySize" "AvatarOverlaySize" NOT NULL DEFAULT 'MEDIUM';

-- AlterTable
ALTER TABLE "video_scenes" ADD COLUMN     "avatarDisplay" "SceneAvatarDisplay" NOT NULL DEFAULT 'BUBBLE',
ADD COLUMN     "avatarPosition" "AvatarOverlayPosition",
ADD COLUMN     "avatarSize" "AvatarOverlaySize";

-- CreateTable
CREATE TABLE "overlay_clips" (
    "id" TEXT NOT NULL,
    "generatedVideoId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "request" JSONB NOT NULL,
    "status" "OverlayClipStatus" NOT NULL DEFAULT 'QUEUED',
    "heygenVideoId" TEXT,
    "durationSeconds" DOUBLE PRECISION,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "overlay_clips_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "overlay_clips_heygenVideoId_key" ON "overlay_clips"("heygenVideoId");

-- CreateIndex
CREATE INDEX "overlay_clips_status_idx" ON "overlay_clips"("status");

-- CreateIndex
CREATE UNIQUE INDEX "overlay_clips_generatedVideoId_order_key" ON "overlay_clips"("generatedVideoId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "generated_videos_hyperframesRenderId_key" ON "generated_videos"("hyperframesRenderId");

-- AddForeignKey
ALTER TABLE "overlay_clips" ADD CONSTRAINT "overlay_clips_generatedVideoId_fkey" FOREIGN KEY ("generatedVideoId") REFERENCES "generated_videos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

