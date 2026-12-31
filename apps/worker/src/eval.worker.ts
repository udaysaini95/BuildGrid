import {
  EVALUATION_QUEUE_NAME,
  type EvalJobPayload,
  type EvalStreamEvent,
  evalEventChannel,
} from "@buildgrid/shared";
import { Worker } from "bullmq";
import { prisma, redisConnection, redisPublisher } from "./clients.js";
import { type DockerRunResult, runInSandboxContainer } from "./dockerRunner.js";
import { workerEnv } from "./env.js";

export interface NormalizedTestRow {
  testCaseDefId: string | null;
  title: string;
  status: "PASSED" | "FAILED" | "SKIPPED";
  durationMs: number | null;
  failureSummary: string | null;
}

export function normalizeEvaluationResults(
  defs: Array<{ id: string; title: string }>,
  result: Pick<DockerRunResult, "testResults" | "terminalStatus" | "safeLogs" | "totalCount">
): {
  normalizedResults: NormalizedTestRow[];
  passedCount: number;
  totalCount: number;
} {
  const defsByTitle = new Map(defs.map((tc) => [tc.title, tc]));
  const reportedByTitle = new Map(result.testResults.map((tr) => [tr.title, tr]));

  const defaultFailureSummary =
    result.terminalStatus === "TIMED_OUT"
      ? "Execution timed out"
      : result.safeLogs.trim()
        ? `Suite failed before running this test:\n${result.safeLogs.slice(-900)}`
        : "Test suite failed before executing this test case.";

  const normalizedResults: NormalizedTestRow[] =
    defs.length > 0
      ? [
          ...defs.map((tc) => {
            const matched = reportedByTitle.get(tc.title);
            if (matched) {
              return {
                testCaseDefId: tc.id,
                title: matched.title,
                status: matched.status,
                durationMs: matched.durationMs,
                failureSummary: matched.failureSummary,
              };
            }
            return {
              testCaseDefId: tc.id,
              title: tc.title,
              status: "FAILED" as const,
              durationMs: null,
              failureSummary: defaultFailureSummary,
            };
          }),
          ...result.testResults
            .filter((tr) => !defsByTitle.has(tr.title))
            .map((tr) => ({
              testCaseDefId: null,
              title: tr.title,
              status: tr.status,
              durationMs: tr.durationMs,
              failureSummary: tr.failureSummary,
            })),
        ]
      : result.testResults.map((tr) => ({
          testCaseDefId: null,
          title: tr.title,
          status: tr.status,
          durationMs: tr.durationMs,
          failureSummary: tr.failureSummary,
        }));

  const passedCount = normalizedResults.filter((r) => r.status === "PASSED").length;
  const totalCount =
    defs.length > 0 ? Math.max(defs.length, result.totalCount) : result.totalCount;

  return { normalizedResults, passedCount, totalCount };
}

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

        const { normalizedResults, passedCount, totalCount } = normalizeEvaluationResults(
          session.assessment.testCases,
          result
        );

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
