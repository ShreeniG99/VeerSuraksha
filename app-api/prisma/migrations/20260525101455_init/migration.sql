-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'GOV', 'RESPONDER', 'PUBLIC');

-- CreateEnum
CREATE TYPE "ContentType" AS ENUM ('AUDIO', 'TEXT');

-- CreateEnum
CREATE TYPE "FlagStatus" AS ENUM ('PENDING', 'FLAGGED', 'SOFT_BLOCKED', 'HARD_BLOCKED', 'CLEARED');

-- CreateEnum
CREATE TYPE "RiskAction" AS ENUM ('LOG', 'FLAG', 'SOFT_BLOCK', 'HARD_BLOCK', 'ALWAYS_PASS', 'UNVERIFIED');

-- CreateEnum
CREATE TYPE "CrisisLevel" AS ENUM ('SOFT', 'MODERATE', 'FULL');

-- CreateEnum
CREATE TYPE "ReviewDecision" AS ENUM ('CONFIRMED_BLOCK', 'CLEARED', 'ESCALATED');

-- CreateEnum
CREATE TYPE "WhitelistType" AS ENUM ('EXACT', 'WILDCARD');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "totpSecret" TEXT,
    "totpEnabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flags" (
    "id" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "contentType" "ContentType" NOT NULL,
    "lang" TEXT NOT NULL,
    "rawText" TEXT,
    "status" "FlagStatus" NOT NULL,
    "risk" DOUBLE PRECISION,
    "action" "RiskAction",
    "crisisLevel" "CrisisLevel" NOT NULL,
    "explanation" JSONB,
    "jobId" TEXT,
    "submittedBy" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" TEXT NOT NULL,
    "flagId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "decision" "ReviewDecision" NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whitelist" (
    "id" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "type" "WhitelistType" NOT NULL,
    "category" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whitelist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crisis_state" (
    "id" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "level" "CrisisLevel" NOT NULL,
    "setBy" TEXT NOT NULL,
    "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crisis_state_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "key" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "flags_contentHash_key" ON "flags"("contentHash");

-- CreateIndex
CREATE INDEX "flags_status_idx" ON "flags"("status");

-- CreateIndex
CREATE INDEX "flags_risk_idx" ON "flags"("risk");

-- CreateIndex
CREATE UNIQUE INDEX "whitelist_value_key" ON "whitelist"("value");

-- CreateIndex
CREATE INDEX "whitelist_value_idx" ON "whitelist"("value");

-- CreateIndex
CREATE UNIQUE INDEX "crisis_state_region_key" ON "crisis_state"("region");

-- CreateIndex
CREATE INDEX "idempotency_keys_expiresAt_idx" ON "idempotency_keys"("expiresAt");

-- AddForeignKey
ALTER TABLE "flags" ADD CONSTRAINT "flags_submittedBy_fkey" FOREIGN KEY ("submittedBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_flagId_fkey" FOREIGN KEY ("flagId") REFERENCES "flags"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crisis_state" ADD CONSTRAINT "crisis_state_setBy_fkey" FOREIGN KEY ("setBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
