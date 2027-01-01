import type { FastifyInstance } from "fastify";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { verifyAccessToken } from "../auth/tokens.js";
import {
  readExistingPreviewPng,
  renderFallbackPreviewSvg,
} from "../repositories/previewSnapshot.js";
import {
  DIFFICULTY_RANK,
  getPublishedAssessmentBySlugCached,
  getPublishedCatalogCached,
} from "./assessmentCache.js";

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
  app.get("/api/assessments", async (request, reply) => {
    const userId = await extractOptionalUserId(request.headers.authorization);
    const query = request.query as {
      difficulty?: string;
      page?: string;
      limit?: string;
    };

    const { items: catalog, cacheStatus } = await getPublishedCatalogCached();

    const difficultyFilter =
      query.difficulty && query.difficulty.toUpperCase() in DIFFICULTY_RANK
        ? query.difficulty.toUpperCase()
        : null;

    const filtered = difficultyFilter
      ? catalog.filter((item) => item.difficulty === difficultyFilter)
      : catalog;

    const hasPagination = query.page !== undefined || query.limit !== undefined;
    const total = filtered.length;
    const page = hasPagination ? Math.max(1, Number.parseInt(query.page ?? "1", 10) || 1) : 1;
    const limit = hasPagination
      ? Math.min(50, Math.max(1, Number.parseInt(query.limit ?? "20", 10) || 20))
      : Math.max(1, total);

    const visibleItems = hasPagination
      ? filtered.slice((page - 1) * limit, (page - 1) * limit + limit)
      : filtered;

    const attemptsByAssessment = new Map<
      string,
      Array<{
        id: string;
        attemptNumber: number;
        status: string;
        finalPassedCount: number | null;
        finalTotalCount: number | null;
      }>
    >();

    if (userId && visibleItems.length > 0) {
      const sessions = await prisma.assessmentSession.findMany({
        where: {
          userId,
          assessmentId: { in: visibleItems.map((a) => a.id) },
        },
        orderBy: { attemptNumber: "desc" },
        select: {
          id: true,
          assessmentId: true,
          attemptNumber: true,
          status: true,
          finalPassedCount: true,
          finalTotalCount: true,
        },
      });

      for (const s of sessions) {
        const list = attemptsByAssessment.get(s.assessmentId) ?? [];
        list.push({
          id: s.id,
          attemptNumber: s.attemptNumber,
          status: s.status,
          finalPassedCount: s.finalPassedCount,
          finalTotalCount: s.finalTotalCount,
        });
        attemptsByAssessment.set(s.assessmentId, list);
      }
    }

    const hydrated = visibleItems.map((item) => ({
      ...item,
      userAttempts: attemptsByAssessment.get(item.id) ?? [],
    }));

    return reply.header("X-Cache", cacheStatus).send({
      assessments: hydrated,
      meta: {
        cacheStatus,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  });

  app.get("/api/assessments/:slug/preview-snapshot", async (request, reply) => {
    const { slug } = request.params as { slug: string };

    const repoVersion = await prisma.repositoryVersion.findUnique({
      where: { slug },
      select: {
        slug: true,
        title: true,
        stackTags: true,
        previewConfig: true,
        assessments: {
          take: 1,
          orderBy: { createdAt: "desc" },
          select: {
            testCases: {
              orderBy: { orderIndex: "asc" },
              select: { title: true },
            },
          },
        },
      },
    });

    if (!repoVersion) {
      throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Assessment not found");
    }

    const png = await readExistingPreviewPng(repoVersion.slug);
    if (png) {
      return reply
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .header("Content-Type", "image/png")
        .header("Cache-Control", "public, max-age=300")
        .send(png);
    }

    const svg = renderFallbackPreviewSvg({
      slug: repoVersion.slug,
      title: repoVersion.title,
      stackTags: repoVersion.stackTags,
      hasPreviewSupport: Boolean(repoVersion.previewConfig),
      tests: repoVersion.assessments[0]?.testCases ?? [],
    });

    return reply
      .header("Cross-Origin-Resource-Policy", "cross-origin")
      .header("Content-Type", "image/svg+xml; charset=utf-8")
      .header("Cache-Control", "public, max-age=60")
      .send(svg);
  });

  app.get("/api/assessments/:slug", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const userId = await extractOptionalUserId(request.headers.authorization);

    const { assessment, cacheStatus } = await getPublishedAssessmentBySlugCached(slug);
    if (!assessment) {
      throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Assessment not found");
    }

    const userAttempts = userId
      ? await prisma.assessmentSession.findMany({
          where: { userId, assessmentId: assessment.id },
          orderBy: { attemptNumber: "desc" },
        })
      : [];

    return reply.header("X-Cache", cacheStatus).send({
      assessment: {
        ...assessment,
        userAttempts,
      },
    });
  });
}
