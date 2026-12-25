import { TerminalExecSchema, WorkspacePatchSchema } from "@buildgrid/shared";
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/auth.middleware.js";
import {
  execLocalTerminal,
  getSessionWorkspace,
  patchSessionWorkspace,
  startOrResumeSession,
} from "./sessions.service.js";

export async function sessionsRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/api/assessments/:assessmentId/sessions",
    { preHandler: requireAuth },
    async (request, reply) => {
      const { assessmentId } = request.params as { assessmentId: string };
      const result = await startOrResumeSession(request.authUser!.userId, assessmentId);
      return reply.status(result.resumed ? 200 : 201).send(result);
    }
  );

  app.get(
    "/api/sessions/:sessionId",
    { preHandler: requireAuth },
    async (request) => {
      const { sessionId } = request.params as { sessionId: string };
      return getSessionWorkspace(request.authUser!.userId, sessionId);
    }
  );

  app.patch(
    "/api/sessions/:sessionId/workspace",
    { preHandler: requireAuth },
    async (request) => {
      const { sessionId } = request.params as { sessionId: string };
      const input = WorkspacePatchSchema.parse(request.body);
      return patchSessionWorkspace(request.authUser!.userId, sessionId, input);
    }
  );

  app.post(
    "/api/sessions/:sessionId/terminal/exec",
    { preHandler: requireAuth },
    async (request) => {
      const { sessionId } = request.params as { sessionId: string };
      const input = TerminalExecSchema.parse(request.body);
      return execLocalTerminal(request.authUser!.userId, sessionId, input.command);
    }
  );
}
