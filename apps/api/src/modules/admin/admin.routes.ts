import {
  AdminDemoResetSchema,
  AdminImportRepositorySchema,
  AdminUpdateAssessmentStatusSchema,
  AdminUpdateUserRoleSchema,
} from "@buildgrid/shared";
import type { FastifyInstance } from "fastify";
import { requireAdmin } from "../auth/auth.middleware.js";
import { importRepositorySource } from "../repositories/repoImporter.service.js";
import {
  getAdminOverview,
  reindexAssessmentAi,
  resetDemoEnvironment,
  triggerAssessmentValidation,
  updateAdminUserRole,
  updateAssessmentStatus,
} from "./admin.service.js";

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/admin/overview", { preHandler: requireAdmin }, async () => {
    return getAdminOverview();
  });

  app.post(
    "/api/admin/repositories/import",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const input = AdminImportRepositorySchema.parse(request.body);
      const imported = await importRepositorySource(input, request.authUser!.userId);
      return reply.status(201).send(imported);
    }
  );

  app.post(
    "/api/admin/assessments/:assessmentId/validate",
    { preHandler: requireAdmin },
    async (request, reply) => {
      const { assessmentId } = request.params as { assessmentId: string };
      const res = await triggerAssessmentValidation(request.authUser!.userId, assessmentId);
      return reply.status(202).send(res);
    }
  );

  app.patch(
    "/api/admin/assessments/:assessmentId/status",
    { preHandler: requireAdmin },
    async (request) => {
      const { assessmentId } = request.params as { assessmentId: string };
      const input = AdminUpdateAssessmentStatusSchema.parse(request.body);
      return updateAssessmentStatus(assessmentId, input.status);
    }
  );

  app.post(
    "/api/admin/assessments/:assessmentId/reindex",
    { preHandler: requireAdmin },
    async (request) => {
      const { assessmentId } = request.params as { assessmentId: string };
      return reindexAssessmentAi(assessmentId);
    }
  );

  app.post(
    "/api/admin/demo/reset",
    { preHandler: requireAdmin },
    async (request) => {
      AdminDemoResetSchema.parse(request.body);
      return resetDemoEnvironment();
    }
  );

  app.patch(
    "/api/admin/users/:userId/role",
    { preHandler: requireAdmin },
    async (request) => {
      const { userId } = request.params as { userId: string };
      const input = AdminUpdateUserRoleSchema.parse(request.body);
      return updateAdminUserRole(request.authUser!.userId, userId, input.role);
    }
  );
}
