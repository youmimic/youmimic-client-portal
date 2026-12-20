-- Safe additive migration: client-made AI looks. New enum and nullable/defaulted
-- columns on avatar_looks (every existing look becomes FILMED), plus the
-- ai_look_generations table that counts AI looks per avatar per billing period.

-- CreateEnum
CREATE TYPE "LookSource" AS ENUM ('FILMED', 'AI');

-- AlterTable
ALTER TABLE "avatar_looks" ADD COLUMN     "createdByUserId" TEXT,
ADD COLUMN     "generationError" TEXT,
ADD COLUMN     "presetKey" TEXT,
ADD COLUMN     "prompt" TEXT,
ADD COLUMN     "source" "LookSource" NOT NULL DEFAULT 'FILMED';

-- CreateTable
CREATE TABLE "ai_look_generations" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "avatarId" TEXT NOT NULL,
    "heygenLookId" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "refunded" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_look_generations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_look_generations_heygenLookId_key" ON "ai_look_generations"("heygenLookId");

-- CreateIndex
CREATE INDEX "ai_look_generations_avatarId_periodStart_idx" ON "ai_look_generations"("avatarId", "periodStart");

-- AddForeignKey
ALTER TABLE "avatar_looks" ADD CONSTRAINT "avatar_looks_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_look_generations" ADD CONSTRAINT "ai_look_generations_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_look_generations" ADD CONSTRAINT "ai_look_generations_avatarId_fkey" FOREIGN KEY ("avatarId") REFERENCES "avatars"("id") ON DELETE CASCADE ON UPDATE CASCADE;

