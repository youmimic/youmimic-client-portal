-- What HeyGen actually charged for each video (from its request log).
ALTER TABLE "generated_videos" ADD COLUMN "actualCostCents" DOUBLE PRECISION,
ADD COLUMN "costCheckedAt" TIMESTAMP(3);
