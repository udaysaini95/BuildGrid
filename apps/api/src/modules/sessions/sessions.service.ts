import {
  type WorkspacePatchInput,
  isPathCreatable,
  isPathLocked,
  normalizeRepoPath,
} from "@buildgrid/shared";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { autoSubmitQueue } from "../../lib/queues.js";
import { enqueueVisibleRun } from "../evaluation/evaluation.service.js";
import { defaultPreviewOrchestrator } from "../preview/previewManager.js";
import {
  mergeWorkspaceFiles,
  readTemplateFiles,
} from "../repositories/templateLoader.js";
import { snapshotStore } from "../workspace/postgresSnapshotStore.js";

async function loadOwnedSession(userId: string, sessionId: string) {
  const session = await prisma.assessmentSession.findUnique({
    where: { id: sessionId },
    include: {
      assessment: {
        include: {
          repositoryVersion: true,
          testCases: { orderBy: { orderIndex: "asc" } },
        },
      },
      workspaceState: true,
      evaluationRuns: {
        orderBy: { createdAt: "desc" },
        take: 1,
        include: { testResults: true },
      },
    },
  });

  if (!session) {
    throw new AppError(404, "SESSION_NOT_FOUND", "Assessment session not found");
  }

  if (session.userId !== userId) {
    throw new AppError(403, "FORBIDDEN", "You do not have access to this session");
  }

  return session;
}

export async function startOrResumeSession(userId: string, assessmentId: string) {
  const assessment = await prisma.assessment.findUnique({
    where: { id: assessmentId },
    include: { repositoryVersion: true },
  });

  if (!assessment || assessment.status !== "PUBLISHED") {
    throw new AppError(404, "ASSESSMENT_NOT_FOUND", "Published assessment not found");
  }

  const now = new Date();

  const activeSession = await prisma.assessmentSession.findFirst({
    where: { userId, assessmentId, attemptNumber: { gt: 0 }, status: "ACTIVE" },
    orderBy: { attemptNumber: "desc" },
  });

  if (activeSession) {
    if (activeSession.expiresAt > now) {
      return {
        sessionId: activeSession.id,
        attemptNumber: activeSession.attemptNumber,
        resumed: true,
      };
    }

    // Lazily lock expired session (Milestone 3 BullMQ delayed job handles proactive auto-submit)
    await prisma.assessmentSession.updateMany({
      where: { id: activeSession.id, status: "ACTIVE" },
      data: {
        status: "COMPLETED",
        submittedAt: activeSession.expiresAt,
        submissionReason: "AUTO_TIMEOUT",
      },
    });
  }

  const usedCount = await prisma.assessmentSession.count({
    where: { userId, assessmentId, attemptNumber: { gt: 0 } },
  });

  if (usedCount >= assessment.repositoryVersion.maxAttempts) {
    throw new AppError(
      403,
      "MAX_ATTEMPTS_REACHED",
      `You have used all ${assessment.repositoryVersion.maxAttempts} allowed attempts for this assessment`
    );
  }

  const expiresAt = new Date(now.getTime() + assessment.repositoryVersion.durationSec * 1000);

  const created = await prisma.$transaction(async (tx) => {
    return tx.assessmentSession.create({
      data: {
        userId,
        assessmentId,
        attemptNumber: usedCount + 1,
        status: "ACTIVE",
        startedAt: now,
        expiresAt,
        workspaceState: {
          create: {
            modifiedFiles: {},
            deletedFiles: [],
            revision: 1,
            totalBytes: 0,
          },
        },
        aiConversation: {
          create: {},
        },
      },
    });
  });

  const jobId = `autosubmit-${created.id}`;
  await autoSubmitQueue.add(
    "auto-submit",
    { sessionId: created.id },
    {
      jobId,
      delay: assessment.repositoryVersion.durationSec * 1000,
      removeOnComplete: 100,
      removeOnFail: 100,
    }
  );

  await prisma.assessmentSession.update({
    where: { id: created.id },
    data: { autoSubmitJobId: jobId },
  });

  return {
    sessionId: created.id,
    attemptNumber: created.attemptNumber,
    resumed: false,
  };
}

export async function getSessionWorkspace(userId: string, sessionId: string) {
  const session = await loadOwnedSession(userId, sessionId);
  const repo = session.assessment.repositoryVersion;

  const baselineFiles = await readTemplateFiles(repo.templateDir);
  const overlay = {
    modifiedFiles: ((session.workspaceState?.modifiedFiles ?? {}) as Record<string, string>),
    deletedFiles: session.workspaceState?.deletedFiles ?? [],
    revision: session.workspaceState?.revision ?? 1,
  };

  const files = mergeWorkspaceFiles(baselineFiles, overlay, repo.lockedPaths);
  const now = Date.now();
  const secondsRemaining =
    session.status === "ACTIVE"
      ? Math.max(0, Math.floor((session.expiresAt.getTime() - now) / 1000))
      : 0;

  const cooldownRemainingSec = session.lastRunAt
    ? Math.max(
        0,
        Math.ceil(
          (session.lastRunAt.getTime() + repo.runCooldownSec * 1000 - now) / 1000
        )
      )
    : 0;

  return {
    session: {
      id: session.id,
      status: session.status,
      attemptNumber: session.attemptNumber,
      maxAttempts: repo.maxAttempts,
      startedAt: session.startedAt,
      expiresAt: session.expiresAt,
      secondsRemaining,
      cooldownRemainingSec,
      runCooldownSec: repo.runCooldownSec,
      aiMessagesUsed: session.aiMessagesUsed,
      aiQuota: repo.aiQuota,
      finalPassedCount: session.finalPassedCount,
      finalTotalCount: session.finalTotalCount,
      submissionReason: session.submissionReason,
    },
    assessment: {
      id: session.assessment.id,
      slug: repo.slug,
      title: repo.title,
      difficulty: repo.difficulty,
      stackTags: repo.stackTags,
      lockedPaths: repo.lockedPaths,
      creatableRoots: repo.creatableRoots,
      hasPreviewSupport: Boolean(repo.previewConfig),
      testCases: session.assessment.testCases,
    },
    revision: overlay.revision,
    files,
    latestRun: session.evaluationRuns[0] ?? null,
  };
}

export async function patchSessionWorkspace(
  userId: string,
  sessionId: string,
  input: WorkspacePatchInput
) {
  const session = await loadOwnedSession(userId, sessionId);
  const repo = session.assessment.repositoryVersion;

  if (session.status !== "ACTIVE") {
    throw new AppError(403, "SESSION_LOCKED", "Session is no longer editable");
  }
  if (new Date() > session.expiresAt) {
    throw new AppError(403, "SESSION_EXPIRED", "Assessment time has expired");
  }

  const baselineFiles = await readTemplateFiles(repo.templateDir);
  const current = (await snapshotStore.getWorkingState(sessionId)) ?? {
    modifiedFiles: {},
    deletedFiles: [],
    revision: 1,
  };

  const nextModified = { ...current.modifiedFiles };
  const deletedSet = new Set(current.deletedFiles);

  for (const [rawPath, content] of Object.entries(input.upserts)) {
    const safePath = normalizeRepoPath(rawPath);
    if (!safePath) {
      throw new AppError(400, "INVALID_PATH", `Invalid path: ${rawPath}`);
    }
    if (isPathLocked(safePath, repo.lockedPaths)) {
      throw new AppError(403, "LOCKED_PATH", `Cannot modify locked file: ${safePath}`);
    }

    const existsInBaseline = Object.prototype.hasOwnProperty.call(baselineFiles, safePath);
    if (!existsInBaseline && !isPathCreatable(safePath, repo.creatableRoots, repo.lockedPaths)) {
      throw new AppError(
        403,
        "PATH_NOT_CREATABLE",
        `New files may only be created inside: ${repo.creatableRoots.join(", ")}`
      );
    }

    deletedSet.delete(safePath);
    if (existsInBaseline && baselineFiles[safePath] === content) {
      delete nextModified[safePath];
    } else {
      nextModified[safePath] = content;
    }
  }

  for (const rawDelete of input.deletes) {
    const safePath = normalizeRepoPath(rawDelete);
    if (!safePath) {
      throw new AppError(400, "INVALID_PATH", `Invalid delete path: ${rawDelete}`);
    }
    if (isPathLocked(safePath, repo.lockedPaths)) {
      throw new AppError(403, "LOCKED_PATH", `Cannot delete locked file: ${safePath}`);
    }

    const existsInBaseline = Object.prototype.hasOwnProperty.call(baselineFiles, safePath);
    if (existsInBaseline && !isPathCreatable(safePath, repo.creatableRoots, repo.lockedPaths)) {
      throw new AppError(
        403,
        "PATH_NOT_DELETABLE",
        `Cannot delete baseline file outside creatable roots: ${safePath}`
      );
    }

    delete nextModified[safePath];
    if (existsInBaseline) {
      deletedSet.add(safePath);
    }
  }

  const saved = await snapshotStore.saveWorkingState(
    sessionId,
    {
      modifiedFiles: nextModified,
      deletedFiles: Array.from(deletedSet),
      revision: input.expectedRevision,
    },
    input.expectedRevision
  );

  const syncedToPreview = await defaultPreviewOrchestrator.syncIfAwake({
    sessionId,
    modifiedFiles: saved.modifiedFiles,
    deletedFiles: saved.deletedFiles,
    lockedPaths: repo.lockedPaths,
    revision: saved.revision,
  });

  return {
    revision: saved.revision,
    savedAt: new Date().toISOString(),
    syncedToPreview,
  };
}

export async function execLocalTerminal(
  userId: string,
  sessionId: string,
  rawCommand: string
): Promise<{
  exitCode: number;
  output: string;
  triggerRun?: boolean;
  evaluationRunId?: string;
}> {
  const session = await loadOwnedSession(userId, sessionId);
  const repo = session.assessment.repositoryVersion;

  if (session.status !== "ACTIVE") {
    throw new AppError(403, "SESSION_LOCKED", "Session is locked");
  }

  const cmd = rawCommand.trim();
  if (cmd === "help") {
    return {
      exitCode: 0,
      output: [
        "BuildGrid Command-Scoped Terminal (sandbox allowlist):",
        "  npm test         Run assessment tests in isolated Docker + MongoDB worker",
        "  ls [prefix]      List repository files",
        "  cat <path>       Print file content",
        "  pwd              Print working directory",
        "  clear            Clear terminal screen",
      ].join("\n"),
    };
  }

  if (cmd === "pwd") {
    return { exitCode: 0, output: "/work/repo" };
  }

  if (cmd === "npm test" || cmd.startsWith("npm test ")) {
    const queued = await enqueueVisibleRun(userId, sessionId);
    return {
      exitCode: 0,
      triggerRun: true,
      evaluationRunId: queued.evaluationRunId,
      output: `Queued isolated sandbox run (${queued.evaluationRunId.slice(0, 8)})...`,
    };
  }

  const baselineFiles = await readTemplateFiles(repo.templateDir);
  const overlay = (await snapshotStore.getWorkingState(sessionId)) ?? {
    modifiedFiles: {},
    deletedFiles: [],
    revision: 1,
  };
  const files = mergeWorkspaceFiles(baselineFiles, overlay, repo.lockedPaths);

  if (cmd === "ls" || cmd.startsWith("ls ")) {
    const prefix = cmd === "ls" ? "" : normalizeRepoPath(cmd.slice(3).trim()) ?? "";
    const matching = files
      .filter((f) => !prefix || f.path === prefix || f.path.startsWith(`${prefix}/`))
      .map((f) => (f.locked ? `${f.path}  [locked]` : f.path));

    return {
      exitCode: matching.length > 0 ? 0 : 1,
      output: matching.length > 0 ? matching.join("\n") : `ls: no files matching '${prefix}'`,
    };
  }

  if (cmd.startsWith("cat ")) {
    const rawTarget = cmd.slice(4).trim();
    const safeTarget = normalizeRepoPath(rawTarget);
    if (!safeTarget) {
      return { exitCode: 1, output: `cat: invalid path '${rawTarget}'` };
    }
    const found = files.find((f) => f.path === safeTarget);
    if (!found) {
      return { exitCode: 1, output: `cat: ${safeTarget}: No such file` };
    }
    return { exitCode: 0, output: found.content };
  }

  return {
    exitCode: 126,
    output: `Command not permitted in sandbox terminal: '${cmd}'. Type 'help' for allowed commands.`,
  };
}
