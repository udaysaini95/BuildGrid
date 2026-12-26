import {
  EVALUATION_QUEUE_NAME,
  type EvalJobPayload,
  type EvalStreamEvent,
  evalEventChannel,
} from "@buildgrid/shared";
import { Worker } from "bullmq";
import { prisma, redisConnection, redisPublisher } from "./clients.js";
import { runInSandboxContainer } from "./dockerRunner.js";
import { workerEnv } from "./env.js";

async function publishEvent(runId: string, event: EvalStreamEvent): Promise<void> {
  await redisPublisher.publish(evalEventChannel(runId), JSON.stringify(event));
}

async function setRunStatus(
  runId: string,
  status: "PROVISIONING" | "PREPARING" | "EXECUTING" | "COLLECTING"
): Promise<void> {
  await prisma.evaluationRun.update({
    where: { id: runId },
    data: { status },
  });
  await publishEvent(runId, { type: "status", evaluationRunId: runId, status });
}

export function createEvaluationWorker(): Worker<EvalJobPayload> {
  return new Worker<EvalJobPayload>(
    EVALUATION_QUEUE_NAME,
    async (job) => {
      const data = job.data;
      const runId = data.evaluationRunId;

      try {
        await setRunStatus(runId, "PROVISIONING");

        const snapshot = await prisma.workspaceSnapshot.findUnique({
          where: { id: data.snapshotId },
        });
        const session = await prisma.assessmentSession.findUnique({
          where: { id: data.sessionId },
          include: {
            assessment: {
              include: {
                testCases: { orderBy: { orderIndex: "asc" } },
              },
            },
          },
        });

        if (!snapshot || !session) {
          return;
        }

        await setRunStatus(runId, "PREPARING");

        const modifiedFiles = (snapshot.modifiedFiles ?? {}) as Record<string, string>;
        const deletedFiles = snapshot.deletedFiles ?? [];

        await setRunStatus(runId, "EXECUTING");

        const result = await runInSandboxContainer({
          evaluationRunId: runId,
          baseImageRef: data.baseImageRef,
          modifiedFiles,
          deletedFiles,
          lockedPaths: data.lockedPaths,
          timeoutMs: data.timeoutMs,
          onLogChunk: (chunk) => {
            void publishEvent(runId, { type: "log", evaluationRunId: runId, chunk });
          },
        });

        await setRunStatus(runId, "COLLECTING");

        const defsByTitle = new Map(
          session.assessment.testCases.map((tc) => [tc.title, tc])
        );

        // If container crashed/timed out before running any tests, synthesize FAILED rows from definitions
        const normalizedResults =
          result.testResults.length > 0
            ? result.testResults.map((tr) => ({
                testCaseDefId: defsByTitle.get(tr.title)?.id ?? null,
                title: tr.title,
                status: tr.status,
                durationMs: tr.durationMs,
                failureSummary: tr.failureSummary,
              }))
            : session.assessment.testCases.map((tc) => ({
                testCaseDefId: tc.id,
                title: tc.title,
                status: "FAILED" as const,
                durationMs: null,
                failureSummary:
                  result.terminalStatus === "TIMED_OUT"
                    ? "Execution timed out"
                    : result.safeLogs.slice(0, 500),
              }));

        const totalCount =
          result.totalCount > 0 ? result.totalCount : session.assessment.testCases.length;
        const passedCount = result.passedCount;

        await prisma.$transaction(async (tx) => {
          await tx.testResult.deleteMany({ where: { evaluationRunId: runId } });
          if (normalizedResults.length > 0) {
            await tx.testResult.createMany({
              data: normalizedResults.map((r) => ({
                evaluationRunId: runId,
                testCaseDefId: r.testCaseDefId,
                title: r.title,
                status: r.status,
                durationMs: r.durationMs,
                failureSummary: r.failureSummary,
              })),
            });
          }

          await tx.evaluationRun.update({
            where: { id: runId },
            data: {
              status: result.terminalStatus,
              passedCount,
              totalCount,
              durationMs: result.durationMs,
              safeLogs: result.safeLogs,
              finishedAt: new Date(),
            },
          });

          if (data.evalType === "FINAL_SUBMISSION") {
            if (result.terminalStatus === "INFRA_ERROR") {
              await tx.assessmentSession.update({
                where: { id: session.id },
                data: { status: "FAILED_EVALUATION" },
              });
            } else {
              await tx.assessmentSession.update({
                where: { id: session.id },
                data: {
                  status: "COMPLETED",
                  finalPassedCount: passedCount,
                  finalTotalCount: totalCount,
                  submittedAt: session.submittedAt ?? new Date(),
                },
              });
            }
          } else if (data.evalType === "ADMIN_VALIDATION") {
            const harnessHealthy =
              result.terminalStatus !== "INFRA_ERROR" &&
              result.terminalStatus !== "TIMED_OUT" &&
              result.terminalStatus !== "OOM_KILLED" &&
              normalizedResults.length > 0;

            await tx.repositoryVersion.update({
              where: { id: session.assessment.repositoryVersionId },
              data: {
                validationStatus: harnessHealthy ? "VALIDATED" : "FAILED",
              },
            });

            if (
              session.assessment.status === "VALIDATING" ||
              session.assessment.status === "DRAFT"
            ) {
              await tx.assessment.update({
                where: { id: session.assessment.id },
                data: { status: harnessHealthy ? "READY" : "DRAFT" },
              });
            }
          } else if (result.terminalStatus === "INFRA_ERROR") {
            // Do not penalize candidate with 20s cooldown if worker infra errored
            await tx.assessmentSession.update({
              where: { id: session.id },
              data: { lastRunAt: null },
            });
          }
        });

        await publishEvent(runId, {
          type: "done",
          evaluationRunId: runId,
          status: result.terminalStatus,
          passedCount,
          totalCount,
          durationMs: result.durationMs,
          testResults: normalizedResults.map((r) => ({
            title: r.title,
            status: r.status,
            durationMs: r.durationMs,
            failureSummary: r.failureSummary,
          })),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Worker evaluation crashed";
        await prisma.evaluationRun.update({
          where: { id: runId },
          data: {
            status: "INFRA_ERROR",
            errorMessage: msg,
            safeLogs: msg,
            finishedAt: new Date(),
          },
        });
        if (data.evalType === "FINAL_SUBMISSION") {
          await prisma.assessmentSession.update({
            where: { id: data.sessionId },
            data: { status: "FAILED_EVALUATION" },
          });
        } else if (data.evalType === "ADMIN_VALIDATION") {
          const session = await prisma.assessmentSession.findUnique({
            where: { id: data.sessionId },
            select: { assessmentId: true, assessment: { select: { repositoryVersionId: true } } },
          });
          if (session) {
            await prisma.repositoryVersion.update({
              where: { id: session.assessment.repositoryVersionId },
              data: { validationStatus: "FAILED" },
            });
            await prisma.assessment.updateMany({
              where: { id: session.assessmentId, status: "VALIDATING" },
              data: { status: "DRAFT" },
            });
          }
        }
        await publishEvent(runId, {
          type: "done",
          evaluationRunId: runId,
          status: "INFRA_ERROR",
          passedCount: 0,
          totalCount: 0,
          durationMs: null,
          testResults: [],
        });
        throw err;
      }
    },
    {
      connection: redisConnection,
      concurrency: workerEnv.WORKER_CONCURRENCY,
    }
  );
}
