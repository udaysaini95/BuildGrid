import crypto from "node:crypto";
import { EVAL_TIMEOUT_SECONDS } from "@buildgrid/shared";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { autoSubmitQueue, evaluationQueue } from "../../lib/queues.js";
import { redis } from "../../lib/redis.js";
import { defaultPreviewOrchestrator } from "../preview/previewManager.js";
import {
  mergeWorkspaceFiles,
  readTemplateFiles,
} from "../repositories/templateLoader.js";
import { snapshotStore } from "../workspace/postgresSnapshotStore.js";

const DAILY_RUN_LIMIT = 500;
const IN_FLIGHT_STATUSES = [
  "QUEUED",
  "PROVISIONING",
  "PREPARING",
  "EXECUTING",
  "COLLECTING",
] as const;

async function checkAndIncrementDailyCap(): Promise<void> {
  const dayKey = `eval:daily:${new Date().toISOString().slice(0, 10)}`;
  const count = await redis.incr(dayKey);
  if (count === 1) {
    await redis.expire(dayKey, 48 * 60 * 60);
  }
  if (count > DAILY_RUN_LIMIT) {
    throw new AppError(
      429,
      "DAILY_QUOTA_REACHED",
      "Global daily sandbox evaluation capacity reached. Please try again tomorrow."
    );
  }
}

export async function enqueueVisibleRun(userId: string, sessionId: string) {
  const session = await prisma.assessmentSession.findUnique({
    where: { id: sessionId },
    include: {
      assessment: {
        include: {
          repositoryVersion: true,
          testCases: true,
        },
      },
    },
  });

  if (!session) throw new AppError(404, "SESSION_NOT_FOUND", "Session not found");
  if (session.userId !== userId) throw new AppError(403, "FORBIDDEN", "Access denied");
  if (session.status !== "ACTIVE") {
    throw new AppError(403, "SESSION_LOCKED", "Session is already submitted or locked");
  }

  const now = new Date();
  if (now > session.expiresAt) {
    throw new AppError(403, "SESSION_EXPIRED", "Assessment time has expired");
  }

  const activeRun = await prisma.evaluationRun.findFirst({
    where: {
      sessionId,
      status: { in: [...IN_FLIGHT_STATUSES] },
    },
    select: { id: true },
  });
  if (activeRun) {
    throw new AppError(
      409,
      "RUN_IN_PROGRESS",
      "A test run is already executing for this session"
    );
  }

  const repo = session.assessment.repositoryVersion;
  if (session.lastRunAt) {
    const elapsedMs = now.getTime() - session.lastRunAt.getTime();
    const cooldownMs = repo.runCooldownSec * 1000;
    if (elapsedMs < cooldownMs) {
      const retryAfterSeconds = Math.ceil((cooldownMs - elapsedMs) / 1000);
      throw new AppError(
        429,
        "COOLDOWN_ACTIVE",
        `Please wait ${retryAfterSeconds}s before running tests again`,
        { retryAfterSeconds }
      );
    }
  }

  await checkAndIncrementDailyCap();

  const snapshot = await snapshotStore.freezeSnapshot(sessionId);
  const idempotencyKey = `run:${sessionId}:${crypto.randomUUID()}`;

  const evalRun = await prisma.$transaction(async (tx) => {
    await tx.assessmentSession.update({
      where: { id: sessionId },
      data: { lastRunAt: now },
    });

    return tx.evaluationRun.create({
      data: {
        sessionId,
        snapshotId: snapshot.id,
        evalType: "VISIBLE_RUN",
        idempotencyKey,
        status: "QUEUED",
        totalCount: session.assessment.testCases.length,
      },
    });
  });

  const job = await evaluationQueue.add(
    "eval-run",
    {
      evaluationRunId: evalRun.id,
      sessionId,
      snapshotId: snapshot.id,
      evalType: "VISIBLE_RUN",
      slug: repo.slug,
      baseImageRef: repo.baseImageRef,
      lockedPaths: repo.lockedPaths,
      timeoutMs: (repo.evalTimeoutSec || EVAL_TIMEOUT_SECONDS) * 1000,
    },
    {
      jobId: evalRun.id,
      removeOnComplete: 100,
      removeOnFail: 100,
    }
  );

  await prisma.evaluationRun.update({
    where: { id: evalRun.id },
    data: { bullmqJobId: job.id ?? evalRun.id },
  });

  return {
    evaluationRunId: evalRun.id,
    status: "QUEUED",
    cooldownSec: repo.runCooldownSec,
  };
}

export async function submitSessionFinal(userId: string, sessionId: string) {
  const session = await prisma.assessmentSession.findUnique({
    where: { id: sessionId },
    include: {
      assessment: {
        include: {
          repositoryVersion: true,
          testCases: true,
        },
      },
    },
  });

  if (!session) throw new AppError(404, "SESSION_NOT_FOUND", "Session not found");
  if (session.userId !== userId) throw new AppError(403, "FORBIDDEN", "Access denied");

  // Idempotent return if already submitting or completed
  if (
    session.status === "SUBMITTING" ||
    session.status === "EVALUATING_FINAL" ||
    session.status === "COMPLETED"
  ) {
    const existingFinal = await prisma.evaluationRun.findFirst({
      where: { sessionId, evalType: "FINAL_SUBMISSION" },
      orderBy: { createdAt: "desc" },
    });
    if (existingFinal) {
      return {
        evaluationRunId: existingFinal.id,
        status: existingFinal.status,
        alreadySubmitted: true,
      };
    }
  }

  const now = new Date();
  const transitioned = await prisma.assessmentSession.updateMany({
    where: { id: sessionId, status: "ACTIVE" },
    data: {
      status: "SUBMITTING",
      submissionReason: "MANUAL",
      submittedAt: now,
    },
  });

  if (transitioned.count === 0) {
    throw new AppError(409, "SUBMIT_CONFLICT", "Session submission already in progress");
  }

  // Sleep any active preview container on submission
  void defaultPreviewOrchestrator.sleepPreview(sessionId).catch(() => {});

  // Cancel scheduled auto-submit delayed job cleanly if still pending
  if (session.autoSubmitJobId) {
    try {
      const delayedJob = await autoSubmitQueue.getJob(session.autoSubmitJobId);
      if (delayedJob) await delayedJob.remove();
    } catch {
      // Ignore if job already started/removed
    }
  }

  const snapshot = await snapshotStore.freezeSnapshot(sessionId);
  const idempotencyKey = `final:${sessionId}`;

  const evalRun = await prisma.evaluationRun.upsert({
    where: { idempotencyKey },
    update: {},
    create: {
      sessionId,
      snapshotId: snapshot.id,
      evalType: "FINAL_SUBMISSION",
      idempotencyKey,
      status: "QUEUED",
      totalCount: session.assessment.testCases.length,
    },
  });

  await prisma.assessmentSession.update({
    where: { id: sessionId },
    data: { status: "EVALUATING_FINAL" },
  });

  const repo = session.assessment.repositoryVersion;
  const job = await evaluationQueue.add(
    "eval-run",
    {
      evaluationRunId: evalRun.id,
      sessionId,
      snapshotId: snapshot.id,
      evalType: "FINAL_SUBMISSION",
      slug: repo.slug,
      baseImageRef: repo.baseImageRef,
      lockedPaths: repo.lockedPaths,
      timeoutMs: (repo.evalTimeoutSec || EVAL_TIMEOUT_SECONDS) * 1000,
    },
    {
      jobId: evalRun.id,
      removeOnComplete: 100,
      removeOnFail: 100,
    }
  );

  await prisma.evaluationRun.update({
    where: { id: evalRun.id },
    data: { bullmqJobId: job.id ?? evalRun.id },
  });

  return {
    evaluationRunId: evalRun.id,
    status: "QUEUED",
    alreadySubmitted: false,
  };
}

export async function retryFailedFinalSubmission(userId: string, sessionId: string) {
  const session = await prisma.assessmentSession.findUnique({
    where: { id: sessionId },
    include: {
      assessment: {
        include: { repositoryVersion: true, testCases: true },
      },
    },
  });

  if (!session) throw new AppError(404, "SESSION_NOT_FOUND", "Session not found");
  if (session.userId !== userId) throw new AppError(403, "FORBIDDEN", "Access denied");
  if (session.status !== "FAILED_EVALUATION") {
    throw new AppError(409, "NOT_RETRYABLE", "Only failed final evaluations can be retried");
  }

  const snapshot = await snapshotStore.freezeSnapshot(sessionId);
  const idempotencyKey = `final-retry:${sessionId}:${crypto.randomUUID()}`;
  const repo = session.assessment.repositoryVersion;

  const evalRun = await prisma.evaluationRun.create({
    data: {
      sessionId,
      snapshotId: snapshot.id,
      evalType: "FINAL_SUBMISSION",
      idempotencyKey,
      status: "QUEUED",
      totalCount: session.assessment.testCases.length,
    },
  });

  await prisma.assessmentSession.update({
    where: { id: sessionId },
    data: { status: "EVALUATING_FINAL" },
  });

  await evaluationQueue.add(
    "eval-run",
    {
      evaluationRunId: evalRun.id,
      sessionId,
      snapshotId: snapshot.id,
      evalType: "FINAL_SUBMISSION",
      slug: repo.slug,
      baseImageRef: repo.baseImageRef,
      lockedPaths: repo.lockedPaths,
      timeoutMs: (repo.evalTimeoutSec || EVAL_TIMEOUT_SECONDS) * 1000,
    },
    { jobId: evalRun.id, removeOnComplete: 100, removeOnFail: 100 }
  );

  return { evaluationRunId: evalRun.id, status: "QUEUED" };
}

export async function getOwnedEvaluationRun(userId: string, runId: string) {
  const run = await prisma.evaluationRun.findUnique({
    where: { id: runId },
    include: {
      session: { select: { userId: true } },
      testResults: { orderBy: { id: "asc" } },
    },
  });

  if (!run) throw new AppError(404, "RUN_NOT_FOUND", "Evaluation run not found");
  if (run.session.userId !== userId) throw new AppError(403, "FORBIDDEN", "Access denied");

  return run;
}

export async function getSessionFinalResult(userId: string, sessionId: string) {
  const session = await prisma.assessmentSession.findUnique({
    where: { id: sessionId },
    include: {
      assessment: {
        include: {
          repositoryVersion: true,
          testCases: { orderBy: { orderIndex: "asc" } },
        },
      },
      workspaceState: true,
      evaluationRuns: {
        where: { evalType: "FINAL_SUBMISSION" },
        orderBy: { createdAt: "desc" },
        take: 1,
        include: { testResults: true },
      },
    },
  });

  if (!session) throw new AppError(404, "SESSION_NOT_FOUND", "Session not found");
  if (session.userId !== userId) throw new AppError(403, "FORBIDDEN", "Access denied");

  const repo = session.assessment.repositoryVersion;
  const baselineFiles = await readTemplateFiles(repo.templateDir);
  const overlay = {
    modifiedFiles: ((session.workspaceState?.modifiedFiles ?? {}) as Record<string, string>),
    deletedFiles: session.workspaceState?.deletedFiles ?? [],
    revision: session.workspaceState?.revision ?? 1,
  };
  const files = mergeWorkspaceFiles(baselineFiles, overlay, repo.lockedPaths);

  return {
    session: {
      id: session.id,
      status: session.status,
      attemptNumber: session.attemptNumber,
      maxAttempts: repo.maxAttempts,
      startedAt: session.startedAt,
      submittedAt: session.submittedAt,
      submissionReason: session.submissionReason,
      finalPassedCount: session.finalPassedCount,
      finalTotalCount: session.finalTotalCount ?? session.assessment.testCases.length,
    },
    assessment: {
      id: session.assessment.id,
      slug: repo.slug,
      title: repo.title,
      difficulty: repo.difficulty,
      stackTags: repo.stackTags,
    },
    finalRun: session.evaluationRuns[0] ?? null,
    files,
  };
}
