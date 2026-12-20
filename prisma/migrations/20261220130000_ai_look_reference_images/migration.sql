-- Safe additive migration: photos a client adds to guide an AI look. Two new
-- columns on avatar_looks, defaulted/nullable, so existing rows are unchanged.

-- AlterTable
ALTER TABLE "avatar_looks" ADD COLUMN     "referenceImageUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "referenceRightsConfirmedAt" TIMESTAMP(3);
