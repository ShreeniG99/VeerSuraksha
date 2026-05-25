-- Add defaults for status and crisisLevel
ALTER TABLE flags ALTER COLUMN status SET DEFAULT 'PENDING';
ALTER TABLE flags ALTER COLUMN "crisisLevel" SET DEFAULT 'SOFT';

-- Replace separate status index with composite (status, risk) for review-queue query
DROP INDEX IF EXISTS "flags_status_idx";
CREATE INDEX "flags_status_risk_idx" ON flags (status, risk);

-- Index jobId for Celery result callback lookups
CREATE INDEX "flags_jobId_idx" ON flags ("jobId");

-- Drop redundant whitelist value index (unique constraint already creates B-tree index)
DROP INDEX IF EXISTS "whitelist_value_idx";

-- Prevent duplicate reviews from the same reviewer on the same flag
ALTER TABLE reviews ADD CONSTRAINT "reviews_flagId_reviewerId_key" UNIQUE ("flagId", "reviewerId");
