import { UpdateProfileSchema } from "@buildgrid/shared";
import { Prisma } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth } from "../auth/auth.middleware.js";

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/profile", { preHandler: requireAuth }, async (request) => {
    const userId = request.authUser!.userId;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        createdAt: true,
        profile: true,
        sessions: {
          orderBy: { startedAt: "desc" },
          take: 25,
          select: {
            id: true,
            attemptNumber: true,
            status: true,
            startedAt: true,
            submittedAt: true,
            submissionReason: true,
            finalPassedCount: true,
            finalTotalCount: true,
            assessment: {
              select: {
                id: true,
                repositoryVersion: {
                  select: {
                    slug: true,
                    title: true,
                    difficulty: true,
                    stackTags: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "User account no longer exists");
    }

    return {
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
        profile: user.profile,
      },
      attempts: user.sessions.map((s) => ({
        sessionId: s.id,
        assessmentId: s.assessment.id,
        slug: s.assessment.repositoryVersion.slug,
        title: s.assessment.repositoryVersion.title,
        difficulty: s.assessment.repositoryVersion.difficulty,
        stackTags: s.assessment.repositoryVersion.stackTags,
        attemptNumber: s.attemptNumber,
        status: s.status,
        startedAt: s.startedAt,
        submittedAt: s.submittedAt,
        submissionReason: s.submissionReason,
        finalPassedCount: s.finalPassedCount,
        finalTotalCount: s.finalTotalCount,
      })),
    };
  });

  app.patch("/api/profile", { preHandler: requireAuth }, async (request) => {
    const userId = request.authUser!.userId;
    const input = UpdateProfileSchema.parse(request.body);

    try {
      const updated = await prisma.userProfile.update({
        where: { userId },
        data: {
          displayName: input.displayName,
          handle: input.handle,
          bio: input.bio,
          githubUrl: input.githubUrl,
          avatarUrl: input.avatarUrl,
        },
      });
      return { profile: updated };
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new AppError(409, "HANDLE_TAKEN", "That profile handle is already taken");
      }
      throw err;
    }
  });
}
