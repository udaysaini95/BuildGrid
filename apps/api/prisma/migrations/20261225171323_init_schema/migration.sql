-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "vector";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('CANDIDATE', 'ADMIN');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "Difficulty" AS ENUM ('EASY', 'MEDIUM', 'HARD');

-- CreateEnum
CREATE TYPE "ValidationStatus" AS ENUM ('PENDING', 'VALIDATING', 'VALIDATED', 'FAILED');

-- CreateEnum
CREATE TYPE "IndexStatus" AS ENUM ('PENDING', 'INDEXING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "AssessmentStatus" AS ENUM ('DRAFT', 'VALIDATING', 'READY', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('ACTIVE', 'SUBMITTING', 'EVALUATING_FINAL', 'COMPLETED', 'FAILED_EVALUATION');

-- CreateEnum
CREATE TYPE "SubmissionReason" AS ENUM ('MANUAL', 'AUTO_TIMEOUT');

-- CreateEnum
CREATE TYPE "EvalType" AS ENUM ('VISIBLE_RUN', 'FINAL_SUBMISSION', 'ADMIN_VALIDATION');

-- CreateEnum
CREATE TYPE "EvalStatus" AS ENUM ('QUEUED', 'PROVISIONING', 'PREPARING', 'EXECUTING', 'COLLECTING', 'COMPLETED', 'FAILED_TESTS', 'TIMED_OUT', 'OOM_KILLED', 'INFRA_ERROR');

-- CreateEnum
CREATE TYPE "TestOutcome" AS ENUM ('PASSED', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "MessageSender" AS ENUM ('USER', 'ASSISTANT');

-- CreateEnum
CREATE TYPE "PolicyAction" AS ENUM ('ALLOWED', 'HINT_DOWNGRADED', 'REFUSED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT,
    "googleId" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'CANDIDATE',
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserProfile" (
    "userId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "bio" TEXT,
    "githubUrl" TEXT,
    "avatarUrl" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserProfile_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "RefreshToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "familyId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "replacedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepositoryVersion" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "difficulty" "Difficulty" NOT NULL,
    "stackTags" TEXT[],
    "gitUrl" TEXT,
    "commitSha" TEXT NOT NULL,
    "baseImageRef" TEXT NOT NULL,
    "templateDir" TEXT NOT NULL,
    "durationSec" INTEGER NOT NULL DEFAULT 2400,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "runCooldownSec" INTEGER NOT NULL DEFAULT 20,
    "aiQuota" INTEGER NOT NULL DEFAULT 20,
    "lockedPaths" TEXT[],
    "creatableRoots" TEXT[],
    "testCommand" TEXT NOT NULL,
    "previewConfig" JSONB,
    "validationStatus" "ValidationStatus" NOT NULL DEFAULT 'PENDING',
    "indexStatus" "IndexStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RepositoryVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Assessment" (
    "id" TEXT NOT NULL,
    "repositoryVersionId" TEXT NOT NULL,
    "createdById" TEXT,
    "status" "AssessmentStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Assessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestCaseDefinition" (
    "id" TEXT NOT NULL,
    "assessmentId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "briefSummary" TEXT NOT NULL,
    "orderIndex" INTEGER NOT NULL,

    CONSTRAINT "TestCaseDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssessmentSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assessmentId" TEXT NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "status" "SessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "submissionReason" "SubmissionReason",
    "lastRunAt" TIMESTAMP(3),
    "aiMessagesUsed" INTEGER NOT NULL DEFAULT 0,
    "finalPassedCount" INTEGER,
    "finalTotalCount" INTEGER,
    "autoSubmitJobId" TEXT,

    CONSTRAINT "AssessmentSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceState" (
    "sessionId" TEXT NOT NULL,
    "modifiedFiles" JSONB NOT NULL DEFAULT '{}',
    "deletedFiles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "revision" INTEGER NOT NULL DEFAULT 1,
    "totalBytes" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceState_pkey" PRIMARY KEY ("sessionId")
);

-- CreateTable
CREATE TABLE "WorkspaceSnapshot" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "digest" TEXT NOT NULL,
    "modifiedFiles" JSONB NOT NULL,
    "deletedFiles" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EvaluationRun" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "evalType" "EvalType" NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "bullmqJobId" TEXT,
    "status" "EvalStatus" NOT NULL DEFAULT 'QUEUED',
    "passedCount" INTEGER NOT NULL DEFAULT 0,
    "totalCount" INTEGER NOT NULL DEFAULT 0,
    "durationMs" INTEGER,
    "safeLogs" TEXT,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "EvaluationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TestResult" (
    "id" TEXT NOT NULL,
    "evaluationRunId" TEXT NOT NULL,
    "testCaseDefId" TEXT,
    "title" TEXT NOT NULL,
    "status" "TestOutcome" NOT NULL,
    "durationMs" INTEGER,
    "failureSummary" TEXT,

    CONSTRAINT "TestResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepoEmbeddingChunk" (
    "id" TEXT NOT NULL,
    "repositoryVersionId" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "startLine" INTEGER NOT NULL,
    "endLine" INTEGER NOT NULL,
    "symbolName" TEXT,
    "content" TEXT NOT NULL,
    "embedding" vector(768),

    CONSTRAINT "RepoEmbeddingChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallGraphEdge" (
    "id" TEXT NOT NULL,
    "repositoryVersionId" TEXT NOT NULL,
    "callerFile" TEXT NOT NULL,
    "callerSymbol" TEXT NOT NULL,
    "calleeFile" TEXT NOT NULL,
    "calleeSymbol" TEXT NOT NULL,
    "callLine" INTEGER NOT NULL,

    CONSTRAINT "CallGraphEdge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AIConversation" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AIConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AIMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "sender" "MessageSender" NOT NULL,
    "content" TEXT NOT NULL,
    "attachedFiles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "activeFilePath" TEXT,
    "intentLabel" TEXT,
    "policyAction" "PolicyAction",
    "citations" JSONB,
    "tokensUsed" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AIMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_googleId_key" ON "User"("googleId");

-- CreateIndex
CREATE UNIQUE INDEX "UserProfile_handle_key" ON "UserProfile"("handle");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");

-- CreateIndex
CREATE INDEX "RefreshToken_userId_idx" ON "RefreshToken"("userId");

-- CreateIndex
CREATE INDEX "RefreshToken_familyId_idx" ON "RefreshToken"("familyId");

-- CreateIndex
CREATE UNIQUE INDEX "RepositoryVersion_slug_key" ON "RepositoryVersion"("slug");

-- CreateIndex
CREATE INDEX "TestCaseDefinition_assessmentId_orderIndex_idx" ON "TestCaseDefinition"("assessmentId", "orderIndex");

-- CreateIndex
CREATE UNIQUE INDEX "TestCaseDefinition_assessmentId_externalId_key" ON "TestCaseDefinition"("assessmentId", "externalId");

-- CreateIndex
CREATE INDEX "AssessmentSession_userId_status_idx" ON "AssessmentSession"("userId", "status");

-- CreateIndex
CREATE INDEX "AssessmentSession_assessmentId_idx" ON "AssessmentSession"("assessmentId");

-- CreateIndex
CREATE UNIQUE INDEX "AssessmentSession_userId_assessmentId_attemptNumber_key" ON "AssessmentSession"("userId", "assessmentId", "attemptNumber");

-- CreateIndex
CREATE INDEX "WorkspaceSnapshot_sessionId_idx" ON "WorkspaceSnapshot"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "EvaluationRun_idempotencyKey_key" ON "EvaluationRun"("idempotencyKey");

-- CreateIndex
CREATE INDEX "EvaluationRun_sessionId_createdAt_idx" ON "EvaluationRun"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "TestResult_evaluationRunId_idx" ON "TestResult"("evaluationRunId");

-- CreateIndex
CREATE INDEX "RepoEmbeddingChunk_repositoryVersionId_filePath_idx" ON "RepoEmbeddingChunk"("repositoryVersionId", "filePath");

-- CreateIndex
CREATE INDEX "CallGraphEdge_repositoryVersionId_callerSymbol_idx" ON "CallGraphEdge"("repositoryVersionId", "callerSymbol");

-- CreateIndex
CREATE INDEX "CallGraphEdge_repositoryVersionId_calleeSymbol_idx" ON "CallGraphEdge"("repositoryVersionId", "calleeSymbol");

-- CreateIndex
CREATE UNIQUE INDEX "AIConversation_sessionId_key" ON "AIConversation"("sessionId");

-- CreateIndex
CREATE INDEX "AIMessage_conversationId_createdAt_idx" ON "AIMessage"("conversationId", "createdAt");

-- AddForeignKey
ALTER TABLE "UserProfile" ADD CONSTRAINT "UserProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_repositoryVersionId_fkey" FOREIGN KEY ("repositoryVersionId") REFERENCES "RepositoryVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assessment" ADD CONSTRAINT "Assessment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestCaseDefinition" ADD CONSTRAINT "TestCaseDefinition_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "Assessment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssessmentSession" ADD CONSTRAINT "AssessmentSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssessmentSession" ADD CONSTRAINT "AssessmentSession_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "Assessment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceState" ADD CONSTRAINT "WorkspaceState_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AssessmentSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceSnapshot" ADD CONSTRAINT "WorkspaceSnapshot_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AssessmentSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvaluationRun" ADD CONSTRAINT "EvaluationRun_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AssessmentSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EvaluationRun" ADD CONSTRAINT "EvaluationRun_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "WorkspaceSnapshot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestResult" ADD CONSTRAINT "TestResult_evaluationRunId_fkey" FOREIGN KEY ("evaluationRunId") REFERENCES "EvaluationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TestResult" ADD CONSTRAINT "TestResult_testCaseDefId_fkey" FOREIGN KEY ("testCaseDefId") REFERENCES "TestCaseDefinition"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoEmbeddingChunk" ADD CONSTRAINT "RepoEmbeddingChunk_repositoryVersionId_fkey" FOREIGN KEY ("repositoryVersionId") REFERENCES "RepositoryVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallGraphEdge" ADD CONSTRAINT "CallGraphEdge_repositoryVersionId_fkey" FOREIGN KEY ("repositoryVersionId") REFERENCES "RepositoryVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIConversation" ADD CONSTRAINT "AIConversation_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AssessmentSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AIMessage" ADD CONSTRAINT "AIMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AIConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
