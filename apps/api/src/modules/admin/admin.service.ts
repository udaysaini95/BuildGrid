import { type AssessmentStatusInput, EVAL_TIMEOUT_SECONDS } from "@buildgrid/shared";
import { isAllowlistedAdminEmail } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { evaluationQueue } from "../../lib/queues.js";
import { indexRepositoryVersion } from "../ai-tutor/repoIndexer.service.js";
import { invalidateAssessmentCatalogCache } from "../assessments/assessmentCache.js";
import { enqueueNewAssessmentBroadcast } from "../notifications/emailOutbox.js";
import { seedLocalTemplate } from "../repositories/repoImporter.service.js";

export async function getAdminOverview() {
  const [
    totalUsers,
    activeSessions,
    totalRuns,
    infraErrorCount,
    timedOutCount,
    flaggedAiCount,
    assessments,
    recentRuns,
    flaggedAiLogs,
    users,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.assessmentSession.count({
      where: { status: "ACTIVE", attemptNumber: { gt: 0 } },
    }),
    prisma.evaluationRun.count(),
    prisma.evaluationRun.count({ where: { status: "INFRA_ERROR" } }),
    prisma.evaluationRun.count({ where: { status: "TIMED_OUT" } }),
    prisma.aIMessage.count({
      where: {
        sender: "ASSISTANT",
        policyAction: { in: ["REFUSED", "HINT_DOWNGRADED"] },
      },
    }),
    prisma.assessment.findMany({
      orderBy: { updatedAt: "desc" },
      include: {
        repositoryVersion: true,
        _count: {
          select: {
            testCases: true,
            sessions: { where: { attemptNumber: { gt: 0 } } },
          },
        },
        sessions: {
          where: { attemptNumber: 0 },
          take: 1,
          include: {
            evaluationRuns: {
              where: { evalType: "ADMIN_VALIDATION" },
              orderBy: { createdAt: "desc" },
              take: 1,
              select: {
                id: true,
                status: true,
                passedCount: true,
                totalCount: true,
                durationMs: true,
                createdAt: true,
              },
            },
          },
        },
      },
    }),
    prisma.evaluationRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 25,
      include: {
        session: {
          select: {
            attemptNumber: true,
            user: { select: { email: true } },
            assessment: {
              select: { repositoryVersion: { select: { slug: true } } },
            },
          },
        },
      },
    }),
    prisma.aIMessage.findMany({
      where: {
        sender: "ASSISTANT",
        policyAction: { in: ["REFUSED", "HINT_DOWNGRADED"] },
      },
      orderBy: { createdAt: "desc" },
      take: 25,
      include: {
        conversation: {
          select: {
            sessionId: true,
            session: {
              select: {
                user: { select: { email: true } },
                assessment: {
                  select: { repositoryVersion: { select: { slug: true } } },
                },
              },
            },
          },
        },
      },
    }),
    prisma.user.findMany({
      orderBy: [{ role: "desc" }, { createdAt: "desc" }],
      take: 50,
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        createdAt: true,
        profile: { select: { displayName: true, handle: true } },
        _count: { select: { sessions: { where: { attemptNumber: { gt: 0 } } } } },
      },
    }),
  ]);

  return {
    stats: {
      totalUsers,
      activeSessions,
      totalRuns,
      infraErrorCount,
      timedOutCount,
      flaggedAiCount,
    },
    assessments: assessments.map((a) => ({
      id: a.id,
      status: a.status,
      publishedAt: a.publishedAt,
      updatedAt: a.updatedAt,
      repositoryVersionId: a.repositoryVersion.id,
      slug: a.repositoryVersion.slug,
      title: a.repositoryVersion.title,
      difficulty: a.repositoryVersion.difficulty,
      stackTags: a.repositoryVersion.stackTags,
      gitUrl: a.repositoryVersion.gitUrl,
      commitSha: a.repositoryVersion.commitSha,
      baseImageRef: a.repositoryVersion.baseImageRef,
      templateDir: a.repositoryVersion.templateDir,
      validationStatus: a.repositoryVersion.validationStatus,
      indexStatus: a.repositoryVersion.indexStatus,
      testCount: a._count.testCases,
      candidateSessionCount: a._count.sessions,
      latestValidationRun: a.sessions[0]?.evaluationRuns[0] ?? null,
    })),
    recentRuns: recentRuns.map((r) => ({
      id: r.id,
      sessionId: r.sessionId,
      slug: r.session.assessment.repositoryVersion.slug,
      userEmail: r.session.user.email,
      attemptNumber: r.session.attemptNumber,
      evalType: r.evalType,
      status: r.status,
      passedCount: r.passedCount,
      totalCount: r.totalCount,
      durationMs: r.durationMs,
      errorMessage: r.errorMessage,
      createdAt: r.createdAt,
    })),
    flaggedAiLogs: flaggedAiLogs.map((m) => ({
      id: m.id,
      sessionId: m.conversation.sessionId,
      slug: m.conversation.session.assessment.repositoryVersion.slug,
      userEmail: m.conversation.session.user.email,
      intentLabel: m.intentLabel,
      policyAction: m.policyAction,
      contentPreview: m.content.slice(0, 180),
      createdAt: m.createdAt,
    })),
    users: users.map((u) => ({
      id: u.id,
      email: u.email,
      role: u.role,
      status: u.status,
      isAllowlisted: isAllowlistedAdminEmail(u.email),
      displayName: u.profile?.displayName ?? u.email.split("@")[0] ?? "Developer",
      handle: u.profile?.handle ?? u.id.slice(0, 8),
      sessionCount: u._count.sessions,
      createdAt: u.createdAt,
    })),
  };
}

export async function triggerAssessmentValidation(
  adminUserId: string,
  assessmentId: string
) {
  const assessment = await prisma.assessment.findUnique({
    where: { id: assessmentId },
    include: {
      repositoryVersion: true,
      testCases: true,
    },
  });

  if (!assessment) {
    throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Assessment not found");
  }

  const repo = assessment.repositoryVersion;

  // Use synthetic attemptNumber = 0 validation session so candidate quotas remain untouched
  const valSession = await prisma.assessmentSession.upsert({
    where: {
      userId_assessmentId_attemptNumber: {
        userId: adminUserId,
        assessmentId: assessment.id,
        attemptNumber: 0,
      },
    },
    update: {},
    create: {
      userId: adminUserId,
      assessmentId: assessment.id,
      attemptNumber: 0,
      status: "COMPLETED",
      startedAt: new Date(),
      expiresAt: new Date(),
    },
  });

  const baselineSnapshot = await prisma.workspaceSnapshot.create({
    data: {
      sessionId: valSession.id,
      digest: `admin-baseline-${repo.commitSha}`,
      modifiedFiles: {},
      deletedFiles: [],
    },
  });

  const idempotencyKey = `admin-val:${assessment.id}:${Date.now()}`;
  const evalRun = await prisma.evaluationRun.create({
    data: {
      sessionId: valSession.id,
      snapshotId: baselineSnapshot.id,
      evalType: "ADMIN_VALIDATION",
      idempotencyKey,
      status: "QUEUED",
      totalCount: assessment.testCases.length,
    },
  });

  await prisma.$transaction([
    prisma.repositoryVersion.update({
      where: { id: repo.id },
      data: { validationStatus: "VALIDATING" },
    }),
    prisma.assessment.updateMany({
      where: { id: assessment.id, status: { in: ["DRAFT", "READY"] } },
      data: { status: "VALIDATING" },
    }),
  ]);

  const job = await evaluationQueue.add(
    "eval-run",
    {
      evaluationRunId: evalRun.id,
      sessionId: valSession.id,
      snapshotId: baselineSnapshot.id,
      evalType: "ADMIN_VALIDATION",
      slug: repo.slug,
      baseImageRef: repo.baseImageRef,
      lockedPaths: repo.lockedPaths,
      timeoutMs: (repo.evalTimeoutSec || EVAL_TIMEOUT_SECONDS) * 1000,
    },
    {
      jobId: evalRun.id,
      removeOnComplete: 100,
      removeOnFail: 100,
    }
  );

  await prisma.evaluationRun.update({
    where: { id: evalRun.id },
    data: { bullmqJobId: job.id ?? evalRun.id },
  });

  return {
    evaluationRunId: evalRun.id,
    assessmentId: assessment.id,
    status: "QUEUED",
  };
}

export async function updateAssessmentStatus(
  assessmentId: string,
  nextStatus: AssessmentStatusInput
) {
  const assessment = await prisma.assessment.findUnique({
    where: { id: assessmentId },
    include: { repositoryVersion: true },
  });

  if (!assessment) {
    throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Assessment not found");
  }

  if (
    nextStatus === "PUBLISHED" &&
    assessment.repositoryVersion.validationStatus !== "VALIDATED"
  ) {
    throw new AppError(
      400,
      "VALIDATION_REQUIRED",
      "Run baseline harness validation cleanly before publishing this assessment"
    );
  }

  const isFirstPublishAttempt =
    nextStatus === "PUBLISHED" && assessment.publishedAt === null;

  let shouldBroadcast = false;
  let updated;

  if (isFirstPublishAttempt) {
    const now = new Date();
    const claim = await prisma.assessment.updateMany({
      where: { id: assessmentId, publishedAt: null },
      data: {
        status: "PUBLISHED",
        publishedAt: now,
      },
    });
    shouldBroadcast = claim.count === 1;
    updated = await prisma.assessment.findUniqueOrThrow({
      where: { id: assessmentId },
      select: {
        id: true,
        status: true,
        publishedAt: true,
        updatedAt: true,
      },
    });
  } else {
    updated = await prisma.assessment.update({
      where: { id: assessmentId },
      data: {
        status: nextStatus,
        publishedAt:
          nextStatus === "PUBLISHED"
            ? assessment.publishedAt ?? new Date()
            : assessment.publishedAt,
      },
      select: {
        id: true,
        status: true,
        publishedAt: true,
        updatedAt: true,
      },
    });
  }

  await invalidateAssessmentCatalogCache(assessment.repositoryVersion.slug);

  if (shouldBroadcast) {
    await enqueueNewAssessmentBroadcast(updated.id);
  }

  return { assessment: updated };
}

export async function reindexAssessmentAi(assessmentId: string) {
  const assessment = await prisma.assessment.findUnique({
    where: { id: assessmentId },
    select: { id: true, repositoryVersionId: true },
  });

  if (!assessment) {
    throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Assessment not found");
  }

  const result = await indexRepositoryVersion(assessment.repositoryVersionId);
  return { assessmentId, ...result };
}

export async function resetDemoEnvironment() {
  const candidateSessions = await prisma.assessmentSession.findMany({
    where: { attemptNumber: { gt: 0 } },
    select: { id: true },
  });
  const sessionIds = candidateSessions.map((s) => s.id);

  if (sessionIds.length > 0) {
    // Delete EvaluationRuns before WorkspaceSnapshots because EvaluationRun.snapshot uses onDelete: Restrict
    await prisma.$transaction([
      prisma.evaluationRun.deleteMany({ where: { sessionId: { in: sessionIds } } }),
      prisma.workspaceSnapshot.deleteMany({ where: { sessionId: { in: sessionIds } } }),
      prisma.assessmentSession.deleteMany({ where: { id: { in: sessionIds } } }),
    ]);
  }

  const seeded = await seedLocalTemplate("moviedb", { publish: true });
  await indexRepositoryVersion(seeded.repositoryVersionId);
  await invalidateAssessmentCatalogCache();

  return {
    clearedSessions: sessionIds.length,
    seededSlug: seeded.slug,
  };
}

export async function updateAdminUserRole(
  actingAdminId: string,
  targetUserId: string,
  role: "CANDIDATE" | "ADMIN"
) {
  if (actingAdminId === targetUserId && role !== "ADMIN") {
    throw new AppError(
      400,
      "CANNOT_SELF_DEMOTE",
      "You cannot revoke your own administrator privileges"
    );
  }

  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, email: true, role: true },
  });

  if (!target) {
    throw new AppError(404, "USER_NOT_FOUND", "User not found");
  }

  if (role !== "ADMIN" && isAllowlistedAdminEmail(target.email)) {
    throw new AppError(
      400,
      "ALLOWLISTED_ADMIN",
      "This account is protected by server ADMIN_EMAILS configuration"
    );
  }

  const updated = await prisma.user.update({
    where: { id: targetUserId },
    data: { role },
    select: { id: true, email: true, role: true },
  });

  return { user: updated };
}
