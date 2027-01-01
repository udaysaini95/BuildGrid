import type { FastifyInstance } from "fastify";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { verifyAccessToken } from "../auth/tokens.js";
import {
  hasStaticPublicPreview,
  readExistingPreviewPng,
  renderFallbackPreviewSvg,
} from "../repositories/previewSnapshot.js";

async function extractOptionalUserId(authHeader?: string): Promise<string | null> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  try {
    const principal = await verifyAccessToken(authHeader.slice("Bearer ".length).trim());
    return principal.userId;
  } catch {
    return null;
  }
}

const DIFFICULTY_RANK: Record<string, number> = {
  EASY: 0,
  MEDIUM: 1,
  HARD: 2,
};

async function resolvePreviewPath(slug: string): Promise<string> {
  const hasPublicPng = await hasStaticPublicPreview(slug);
  return hasPublicPng
    ? `/previews/${slug}.png`
    : `/api/assessments/${encodeURIComponent(slug)}/preview-snapshot`;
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

    const mapped = await Promise.all(
      assessments.map(async (a) => ({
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
        previewImageUrl: await resolvePreviewPath(a.repositoryVersion.slug),
        testCount: a.testCases.length,
        testCases: a.testCases,
        userAttempts: Array.isArray(a.sessions) ? a.sessions : [],
      }))
    );

    mapped.sort(
      (a, b) =>
        (DIFFICULTY_RANK[a.difficulty] ?? 99) - (DIFFICULTY_RANK[b.difficulty] ?? 99) ||
        a.durationSec - b.durationSec ||
        a.testCount - b.testCount ||
        a.title.localeCompare(b.title)
    );

    return { assessments: mapped };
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
        hasPreviewSupport: Boolean(assessment.repositoryVersion.previewConfig),
        previewImageUrl: await resolvePreviewPath(assessment.repositoryVersion.slug),
        testCases: assessment.testCases,
        userAttempts: Array.isArray(assessment.sessions) ? assessment.sessions : [],
      },
    };
  });
}
