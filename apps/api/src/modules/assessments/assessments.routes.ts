import type { FastifyInstance } from "fastify";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { verifyAccessToken } from "../auth/tokens.js";

async function extractOptionalUserId(authHeader?: string): Promise<string | null> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  try {
    const principal = await verifyAccessToken(authHeader.slice("Bearer ".length).trim());
    return principal.userId;
  } catch {
    return null;
  }
}

export async function assessmentsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/assessments", async (request) => {
    const userId = await extractOptionalUserId(request.headers.authorization);

    const assessments = await prisma.assessment.findMany({
      where: { status: "PUBLISHED" },
      orderBy: { publishedAt: "desc" },
      include: {
        repositoryVersion: {
          select: {
            slug: true,
            title: true,
            description: true,
            difficulty: true,
            stackTags: true,
            durationSec: true,
            maxAttempts: true,
            runCooldownSec: true,
            previewConfig: true,
          },
        },
        testCases: {
          orderBy: { orderIndex: "asc" },
          select: { id: true, externalId: true, title: true, briefSummary: true },
        },
        sessions: userId
          ? {
              where: { userId },
              orderBy: { attemptNumber: "desc" },
              select: {
                id: true,
                attemptNumber: true,
                status: true,
                finalPassedCount: true,
                finalTotalCount: true,
              },
            }
          : false,
      },
    });

    return {
      assessments: assessments.map((a) => ({
        id: a.id,
        status: a.status,
        publishedAt: a.publishedAt,
        slug: a.repositoryVersion.slug,
        title: a.repositoryVersion.title,
        description: a.repositoryVersion.description,
        difficulty: a.repositoryVersion.difficulty,
        stackTags: a.repositoryVersion.stackTags,
        durationSec: a.repositoryVersion.durationSec,
        maxAttempts: a.repositoryVersion.maxAttempts,
        runCooldownSec: a.repositoryVersion.runCooldownSec,
        hasPreviewSupport: Boolean(a.repositoryVersion.previewConfig),
        testCount: a.testCases.length,
        testCases: a.testCases,
        userAttempts: Array.isArray(a.sessions) ? a.sessions : [],
      })),
    };
  });

  app.get("/api/assessments/:slug", async (request) => {
    const { slug } = request.params as { slug: string };
    const userId = await extractOptionalUserId(request.headers.authorization);

    const assessment = await prisma.assessment.findFirst({
      where: {
        status: "PUBLISHED",
        repositoryVersion: { slug },
      },
      include: {
        repositoryVersion: true,
        testCases: { orderBy: { orderIndex: "asc" } },
        sessions: userId
          ? {
              where: { userId },
              orderBy: { attemptNumber: "desc" },
            }
          : false,
      },
    });

    if (!assessment) {
      throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Assessment not found");
    }

    return {
      assessment: {
        id: assessment.id,
        slug: assessment.repositoryVersion.slug,
        title: assessment.repositoryVersion.title,
        description: assessment.repositoryVersion.description,
        difficulty: assessment.repositoryVersion.difficulty,
        stackTags: assessment.repositoryVersion.stackTags,
        durationSec: assessment.repositoryVersion.durationSec,
        maxAttempts: assessment.repositoryVersion.maxAttempts,
        runCooldownSec: assessment.repositoryVersion.runCooldownSec,
        aiQuota: assessment.repositoryVersion.aiQuota,
        lockedPaths: assessment.repositoryVersion.lockedPaths,
        creatableRoots: assessment.repositoryVersion.creatableRoots,
        testCases: assessment.testCases,
        userAttempts: Array.isArray(assessment.sessions) ? assessment.sessions : [],
      },
    };
  });
}
