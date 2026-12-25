import { type EvalStreamEvent, evalEventChannel } from "@buildgrid/shared";
import type { FastifyInstance } from "fastify";
import { env } from "../../config/env.js";
import { redis } from "../../lib/redis.js";
import { requireAuth } from "../auth/auth.middleware.js";
import {
  enqueueVisibleRun,
  getOwnedEvaluationRun,
  getSessionFinalResult,
  retryFailedFinalSubmission,
  submitSessionFinal,
} from "./evaluation.service.js";

const TERMINAL_RUN_STATUSES = new Set([
  "COMPLETED",
  "FAILED_TESTS",
  "TIMED_OUT",
  "OOM_KILLED",
  "INFRA_ERROR",
]);

export async function evaluationRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/api/sessions/:sessionId/runs",
    { preHandler: requireAuth },
    async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string };
      const res = await enqueueVisibleRun(request.authUser!.userId, sessionId);
      return reply.status(202).send(res);
    }
  );

  app.post(
    "/api/sessions/:sessionId/submit",
    { preHandler: requireAuth },
    async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string };
      const res = await submitSessionFinal(request.authUser!.userId, sessionId);
      return reply.status(202).send(res);
    }
  );

  app.post(
    "/api/sessions/:sessionId/submit/retry",
    { preHandler: requireAuth },
    async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string };
      const res = await retryFailedFinalSubmission(request.authUser!.userId, sessionId);
      return reply.status(202).send(res);
    }
  );

  app.get(
    "/api/evaluation-runs/:runId",
    { preHandler: requireAuth },
    async (request) => {
      const { runId } = request.params as { runId: string };
      const run = await getOwnedEvaluationRun(request.authUser!.userId, runId);
      return { run };
    }
  );

  app.get(
    "/api/sessions/:sessionId/result",
    { preHandler: requireAuth },
    async (request) => {
      const { sessionId } = request.params as { sessionId: string };
      return getSessionFinalResult(request.authUser!.userId, sessionId);
    }
  );

  app.get(
    "/api/evaluation-runs/:runId/stream",
    { preHandler: requireAuth },
    async (request, reply) => {
      const { runId } = request.params as { runId: string };
      const run = await getOwnedEvaluationRun(request.authUser!.userId, runId);

      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": env.WEB_URL,
        "Access-Control-Allow-Credentials": "true",
      });

      const sendEvent = (ev: EvalStreamEvent) => {
        if (!raw.writableEnded) {
          raw.write(`data: ${JSON.stringify(ev)}\n\n`);
        }
      };

      // Emit immediate DB snapshot so fast completions never miss events
      if (TERMINAL_RUN_STATUSES.has(run.status)) {
        if (run.safeLogs) {
          sendEvent({ type: "log", evaluationRunId: run.id, chunk: run.safeLogs });
        }
        sendEvent({
          type: "done",
          evaluationRunId: run.id,
          status: run.status,
          passedCount: run.passedCount,
          totalCount: run.totalCount,
          durationMs: run.durationMs,
          testResults: run.testResults.map((t) => ({
            title: t.title,
            status: t.status,
            durationMs: t.durationMs,
            failureSummary: t.failureSummary,
          })),
        });
        raw.end();
        return;
      }

      sendEvent({ type: "status", evaluationRunId: run.id, status: run.status });

      const subscriber = redis.duplicate();
      const channel = evalEventChannel(run.id);
      let closed = false;

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        void subscriber.unsubscribe(channel).finally(() => {
          subscriber.disconnect();
        });
        if (!raw.writableEnded) raw.end();
      };

      const heartbeat = setInterval(() => {
        if (!raw.writableEnded) raw.write(": heartbeat\n\n");
      }, 15000);

      subscriber.on("message", (_ch, message) => {
        try {
          const ev = JSON.parse(message) as EvalStreamEvent;
          sendEvent(ev);
          if (ev.type === "done") {
            cleanup();
          }
        } catch {
          // Ignore malformed event
        }
      });

      request.raw.on("close", cleanup);
      await subscriber.subscribe(channel);
    }
  );
}
