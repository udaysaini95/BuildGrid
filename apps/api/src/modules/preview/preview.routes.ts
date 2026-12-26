import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/auth.middleware.js";
import {
  getSessionPreviewStatus,
  resetSessionPreviewDb,
  sleepSessionPreview,
  wakeSessionPreview,
} from "./preview.service.js";

export async function previewRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/sessions/:sessionId/preview/status",
    { preHandler: requireAuth },
    async (request) => {
      const { sessionId } = request.params as { sessionId: string };
      return getSessionPreviewStatus(request.authUser!.userId, sessionId);
    }
  );

  app.post(
    "/api/sessions/:sessionId/preview/wake",
    { preHandler: requireAuth },
    async (request) => {
      const { sessionId } = request.params as { sessionId: string };
      return wakeSessionPreview(request.authUser!.userId, sessionId);
    }
  );

  app.post(
    "/api/sessions/:sessionId/preview/sleep",
    { preHandler: requireAuth },
    async (request) => {
      const { sessionId } = request.params as { sessionId: string };
      return sleepSessionPreview(request.authUser!.userId, sessionId);
    }
  );

  app.post(
    "/api/sessions/:sessionId/preview/reset-db",
    { preHandler: requireAuth },
    async (request) => {
      const { sessionId } = request.params as { sessionId: string };
      return resetSessionPreviewDb(request.authUser!.userId, sessionId);
    }
  );
}
