import { AiSendMessageSchema } from "@buildgrid/shared";
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/auth.middleware.js";
import { getAiConversation, sendAiMessage } from "./aiTutor.service.js";

export async function aiTutorRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    "/api/sessions/:sessionId/ai/messages",
    { preHandler: requireAuth },
    async (request) => {
      const { sessionId } = request.params as { sessionId: string };
      return getAiConversation(request.authUser!.userId, sessionId);
    }
  );

  app.post(
    "/api/sessions/:sessionId/ai/messages",
    { preHandler: requireAuth },
    async (request) => {
      const { sessionId } = request.params as { sessionId: string };
      const input = AiSendMessageSchema.parse(request.body);
      return sendAiMessage(request.authUser!.userId, sessionId, input);
    }
  );
}
