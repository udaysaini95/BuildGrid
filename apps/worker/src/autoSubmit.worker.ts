import crypto from "node:crypto";
import {
  AUTOSUBMIT_QUEUE_NAME,
  type AutoSubmitJobPayload,
  EVALUATION_QUEUE_NAME,
  EVAL_TIMEOUT_SECONDS,
  type EvalJobPayload,
} from "@buildgrid/shared";
import { Queue, Worker } from "bullmq";
import { prisma, redisConnection } from "./clients.js";

const evaluationQueue = new Queue<EvalJobPayload>(EVALUATION_QUEUE_NAME, {
  connection: redisConnection,
});

export function createAutoSubmitWorker(): Worker<AutoSubmitJobPayload> {
  return new Worker<AutoSubmitJobPayload>(
    AUTOSUBMIT_QUEUE_NAME,
    async (job) => {
      const { sessionId } = job.data;
      const now = new Date();

      // Atomic conditional transition: no-op if candidate already manually submitted
      const transitioned = await prisma.assessmentSession.updateMany({
        where: { id: sessionId, status: "ACTIVE" },
        data: {
          status: "SUBMITTING",
          submissionReason: "AUTO_TIMEOUT",
          submittedAt: now,
        },
      });

      if (transitioned.count === 0) {
        return;
      }

      const session = await prisma.assessmentSession.findUnique({
        where: { id: sessionId },
        include: {
          workspaceState: true,
          assessment: {
            include: {
              repositoryVersion: true,
              testCases: true,
            },
          },
        },
      });

      if (!session) return;

      const modifiedFiles = ((session.workspaceState?.modifiedFiles ?? {}) as Record<string, string>);
      const deletedFiles = session.workspaceState?.deletedFiles ?? [];
      const sortedModified = Object.fromEntries(
        Object.entries(modifiedFiles).sort(([a], [b]) => a.localeCompare(b))
      );
      const sortedDeleted = [...deletedFiles].sort();
      const digest = crypto
        .createHash("sha256")
        .update(JSON.stringify({ modifiedFiles: sortedModified, deletedFiles: sortedDeleted }))
        .digest("hex");

      const snapshot = await prisma.workspaceSnapshot.create({
        data: {
          sessionId: session.id,
          digest,
          modifiedFiles: sortedModified,
          deletedFiles: sortedDeleted,
        },
      });

      const idempotencyKey = `final:${session.id}`;
      const existingRun = await prisma.evaluationRun.findUnique({
        where: { idempotencyKey },
      });
      if (existingRun) return;

      const repo = session.assessment.repositoryVersion;
      const evalRun = await prisma.evaluationRun.create({
        data: {
          sessionId: session.id,
          snapshotId: snapshot.id,
          evalType: "FINAL_SUBMISSION",
          idempotencyKey,
          status: "QUEUED",
          totalCount: session.assessment.testCases.length,
        },
      });

      await prisma.assessmentSession.update({
        where: { id: session.id },
        data: { status: "EVALUATING_FINAL" },
      });

      const evalJob = await evaluationQueue.add(
        "eval-run",
        {
          evaluationRunId: evalRun.id,
          sessionId: session.id,
          snapshotId: snapshot.id,
          evalType: "FINAL_SUBMISSION",
          slug: repo.slug,
          baseImageRef: repo.baseImageRef,
          lockedPaths: repo.lockedPaths,
          timeoutMs: EVAL_TIMEOUT_SECONDS * 1000,
        },
        {
          jobId: evalRun.id,
          removeOnComplete: 100,
          removeOnFail: 100,
        }
      );

      await prisma.evaluationRun.update({
        where: { id: evalRun.id },
        data: { bullmqJobId: evalJob.id ?? evalRun.id },
      });
    },
    {
      connection: redisConnection,
      concurrency: 4,
    }
  );
}
