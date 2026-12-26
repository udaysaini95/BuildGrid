import type { PreviewConfig, PreviewStatusPayload } from "@buildgrid/shared";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { snapshotStore } from "../workspace/postgresSnapshotStore.js";
import { defaultPreviewOrchestrator, type PreviewOrchestrator } from "./previewManager.js";

async function loadPreviewSession(userId: string, sessionId: string) {
  const session = await prisma.assessmentSession.findUnique({
    where: { id: sessionId },
    include: {
      assessment: {
        include: { repositoryVersion: true },
      },
      workspaceState: true,
    },
  });

  if (!session) throw new AppError(404, "SESSION_NOT_FOUND", "Session not found");
  if (session.userId !== userId) throw new AppError(403, "FORBIDDEN", "Access denied");

  return session;
}

export async function getSessionPreviewStatus(
  userId: string,
  sessionId: string,
  orchestrator: PreviewOrchestrator = defaultPreviewOrchestrator
): Promise<PreviewStatusPayload> {
  const session = await loadPreviewSession(userId, sessionId);
  const previewConfig = session.assessment.repositoryVersion.previewConfig as PreviewConfig | null;
  if (!previewConfig) {
    return {
      supported: false,
      status: "SLEEPING",
      previewToken: null,
      previewUrl: null,
      initialRoute: null,
      lastSyncedRevision: null,
      idleExpiresAt: null,
      idleSecondsRemaining: 0,
      errorMessage: null,
    };
  }

  return orchestrator.getStatus(sessionId, previewConfig.initialRoute ?? "/");
}

export async function wakeSessionPreview(
  userId: string,
  sessionId: string,
  orchestrator: PreviewOrchestrator = defaultPreviewOrchestrator,
  idleTimeoutMs?: number
): Promise<PreviewStatusPayload> {
  const session = await loadPreviewSession(userId, sessionId);
  if (session.status !== "ACTIVE") {
    throw new AppError(403, "SESSION_LOCKED", "Preview is unavailable after session submission");
  }

  const repo = session.assessment.repositoryVersion;
  const previewConfig = repo.previewConfig as PreviewConfig | null;
  if (!previewConfig) {
    throw new AppError(
      400,
      "PREVIEW_UNSUPPORTED",
      "This repository does not define previewConfig in buildgrid.json"
    );
  }

  const overlay = (await snapshotStore.getWorkingState(sessionId)) ?? {
    modifiedFiles: {},
    deletedFiles: [],
    revision: 1,
  };

  return orchestrator.wakePreview({
    sessionId,
    userId,
    baseImageRef: repo.baseImageRef,
    initialRoute: previewConfig.initialRoute ?? "/",
    modifiedFiles: overlay.modifiedFiles,
    deletedFiles: overlay.deletedFiles,
    lockedPaths: repo.lockedPaths,
    revision: overlay.revision,
    idleTimeoutMs,
  });
}

export async function sleepSessionPreview(
  userId: string,
  sessionId: string,
  orchestrator: PreviewOrchestrator = defaultPreviewOrchestrator
): Promise<PreviewStatusPayload> {
  const session = await loadPreviewSession(userId, sessionId);
  const previewConfig = session.assessment.repositoryVersion.previewConfig as PreviewConfig | null;
  await orchestrator.sleepPreview(sessionId);
  return orchestrator.getStatus(sessionId, previewConfig?.initialRoute ?? null);
}

export async function resetSessionPreviewDb(
  userId: string,
  sessionId: string,
  orchestrator: PreviewOrchestrator = defaultPreviewOrchestrator
) {
  const session = await loadPreviewSession(userId, sessionId);
  if (session.status !== "ACTIVE") {
    throw new AppError(403, "SESSION_LOCKED", "Session is locked");
  }
  return orchestrator.resetDb(sessionId);
}
