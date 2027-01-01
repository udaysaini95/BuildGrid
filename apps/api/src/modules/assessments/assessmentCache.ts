import { prisma } from "../../lib/prisma.js";
import { redis } from "../../lib/redis.js";
import { hasStaticPublicPreview } from "../repositories/previewSnapshot.js";

export const ASSESSMENT_CATALOG_CACHE_KEY = "cache:assessments:catalog:v1";
const ASSESSMENT_DETAIL_PREFIX = "cache:assessment:slug:";
const ASSESSMENT_CACHE_TTL_SEC = 300;

export const DIFFICULTY_RANK: Record<string, number> = {
  EASY: 0,
  MEDIUM: 1,
  HARD: 2,
};

export interface CachedCatalogTestCase {
  id: string;
  externalId: string;
  title: string;
  briefSummary: string;
}

export interface CachedCatalogAssessment {
  id: string;
  status: string;
  publishedAt: string | null;
  slug: string;
  title: string;
  description: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  stackTags: string[];
  durationSec: number;
  maxAttempts: number;
  runCooldownSec: number;
  hasPreviewSupport: boolean;
  previewImageUrl: string;
  testCount: number;
  testCases: CachedCatalogTestCase[];
}

export interface CachedAssessmentDetail {
  id: string;
  slug: string;
  title: string;
  description: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  stackTags: string[];
  durationSec: number;
  maxAttempts: number;
  runCooldownSec: number;
  aiQuota: number;
  lockedPaths: string[];
  creatableRoots: string[];
  hasPreviewSupport: boolean;
  previewImageUrl: string;
  testCases: Array<{
    id: string;
    assessmentId: string;
    externalId: string;
    title: string;
    briefSummary: string;
    orderIndex: number;
  }>;
}

export function assessmentDetailCacheKey(slug: string): string {
  return `${ASSESSMENT_DETAIL_PREFIX}${slug}:v1`;
}

async function resolvePreviewPath(slug: string): Promise<string> {
  const hasPublicPng = await hasStaticPublicPreview(slug);
  return hasPublicPng
    ? `/previews/${slug}.png`
    : `/api/assessments/${encodeURIComponent(slug)}/preview-snapshot`;
}

let inflightCatalogLoad: Promise<CachedCatalogAssessment[]> | null = null;
const inflightDetailLoads = new Map<string, Promise<CachedAssessmentDetail | null>>();

async function loadAndPopulateCatalogCache(): Promise<CachedCatalogAssessment[]> {
  if (!inflightCatalogLoad) {
    inflightCatalogLoad = (async () => {
      const assessments = await prisma.assessment.findMany({
        where: { status: "PUBLISHED" },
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
        },
      });

      const mapped: CachedCatalogAssessment[] = await Promise.all(
        assessments.map(async (a) => ({
          id: a.id,
          status: a.status,
          publishedAt: a.publishedAt ? a.publishedAt.toISOString() : null,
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
          // Trim catalog card payload to preview snippet; full suite loads on /api/assessments/:slug
          testCases: a.testCases.slice(0, 3),
        }))
      );

      mapped.sort(
        (a, b) =>
          (DIFFICULTY_RANK[a.difficulty] ?? 99) - (DIFFICULTY_RANK[b.difficulty] ?? 99) ||
          a.durationSec - b.durationSec ||
          a.testCount - b.testCount ||
          a.title.localeCompare(b.title)
      );

      try {
        await redis.set(
          ASSESSMENT_CATALOG_CACHE_KEY,
          JSON.stringify(mapped),
          "EX",
          ASSESSMENT_CACHE_TTL_SEC
        );
      } catch {
        // Fallback smoothly if Redis write blips momentarily
      }

      return mapped;
    })().finally(() => {
      inflightCatalogLoad = null;
    });
  }

  return inflightCatalogLoad;
}

export async function getPublishedCatalogCached(): Promise<{
  items: CachedCatalogAssessment[];
  cacheStatus: "HIT" | "MISS";
}> {
  try {
    const raw = await redis.get(ASSESSMENT_CATALOG_CACHE_KEY);
    if (raw) {
      return {
        items: JSON.parse(raw) as CachedCatalogAssessment[],
        cacheStatus: "HIT",
      };
    }
  } catch {
    // Fall back to Postgres load cleanly if cache read fails
  }

  const items = await loadAndPopulateCatalogCache();
  return { items, cacheStatus: "MISS" };
}

export async function getPublishedAssessmentBySlugCached(slug: string): Promise<{
  assessment: CachedAssessmentDetail | null;
  cacheStatus: "HIT" | "MISS";
}> {
  const key = assessmentDetailCacheKey(slug);
  try {
    const raw = await redis.get(key);
    if (raw) {
      return {
        assessment: JSON.parse(raw) as CachedAssessmentDetail,
        cacheStatus: "HIT",
      };
    }
  } catch {
    // Fall back to Postgres cleanly
  }

  let loader = inflightDetailLoads.get(slug);
  if (!loader) {
    loader = (async () => {
      const assessment = await prisma.assessment.findFirst({
        where: {
          status: "PUBLISHED",
          repositoryVersion: { slug },
        },
        include: {
          repositoryVersion: true,
          testCases: { orderBy: { orderIndex: "asc" } },
        },
      });

      if (!assessment) return null;

      const mapped: CachedAssessmentDetail = {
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
      };

      try {
        await redis.set(key, JSON.stringify(mapped), "EX", ASSESSMENT_CACHE_TTL_SEC);
      } catch {
        // Non-fatal cache write error
      }

      return mapped;
    })().finally(() => {
      inflightDetailLoads.delete(slug);
    });
    inflightDetailLoads.set(slug, loader);
  }

  const assessment = await loader;
  return { assessment, cacheStatus: "MISS" };
}

/**
 * Invalidates shared catalog cache and either a specific slug entry or all
 * slug detail entries via non-blocking Redis SCAN.
 */
export async function invalidateAssessmentCatalogCache(slug?: string): Promise<void> {
  try {
    await redis.del(ASSESSMENT_CATALOG_CACHE_KEY);
    if (slug) {
      await redis.del(assessmentDetailCacheKey(slug));
      return;
    }

    let cursor = "0";
    do {
      const [nextCursor, keys] = await redis.scan(
        cursor,
        "MATCH",
        `${ASSESSMENT_DETAIL_PREFIX}*`,
        "COUNT",
        100
      );
      cursor = nextCursor;
      if (keys.length > 0) {
        await redis.del(...keys);
      }
    } while (cursor !== "0");
  } catch {
    // Cache invalidation is best-effort alongside TTL safety net
  }
}
