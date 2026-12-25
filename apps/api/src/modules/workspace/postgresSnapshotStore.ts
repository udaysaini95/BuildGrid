import crypto from "node:crypto";
import {
  type FrozenSnapshot,
  MAX_CUSTOM_FILES,
  MAX_WORKSPACE_DIFF_BYTES,
  type SnapshotStore,
  type WorkspaceOverlay,
  calculateOverlayBytes,
} from "@buildgrid/shared";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";

export class PostgresSnapshotStore implements SnapshotStore {
  async getWorkingState(sessionId: string): Promise<WorkspaceOverlay | null> {
    const state = await prisma.workspaceState.findUnique({
      where: { sessionId },
    });
    if (!state) return null;

    return {
      modifiedFiles: (state.modifiedFiles ?? {}) as Record<string, string>,
      deletedFiles: state.deletedFiles ?? [],
      revision: state.revision,
    };
  }

  async saveWorkingState(
    sessionId: string,
    overlay: WorkspaceOverlay,
    expectedRevision: number
  ): Promise<WorkspaceOverlay> {
    const fileCount = Object.keys(overlay.modifiedFiles).length;
    if (fileCount > MAX_CUSTOM_FILES) {
      throw new AppError(
        400,
        "TOO_MANY_MODIFIED_FILES",
        `Workspace cannot exceed ${MAX_CUSTOM_FILES} modified or created files`
      );
    }

    const totalBytes = calculateOverlayBytes(overlay.modifiedFiles, overlay.deletedFiles);
    if (totalBytes > MAX_WORKSPACE_DIFF_BYTES) {
      throw new AppError(
        413,
        "WORKSPACE_DIFF_TOO_LARGE",
        `Changed workspace diff exceeds ${Math.round(MAX_WORKSPACE_DIFF_BYTES / (1024 * 1024))} MB limit`
      );
    }

    const updated = await prisma.workspaceState.updateMany({
      where: { sessionId, revision: expectedRevision },
      data: {
        modifiedFiles: overlay.modifiedFiles,
        deletedFiles: overlay.deletedFiles,
        revision: expectedRevision + 1,
        totalBytes,
      },
    });

    if (updated.count === 0) {
      throw new AppError(
        409,
        "REVISION_CONFLICT",
        "Workspace was updated elsewhere. Reload latest files before saving."
      );
    }

    return {
      modifiedFiles: overlay.modifiedFiles,
      deletedFiles: overlay.deletedFiles,
      revision: expectedRevision + 1,
    };
  }

  async freezeSnapshot(sessionId: string): Promise<FrozenSnapshot> {
    const current = await this.getWorkingState(sessionId);
    if (!current) {
      throw new AppError(404, "WORKSPACE_NOT_FOUND", "Workspace state not initialized");
    }

    const sortedModified = Object.fromEntries(
      Object.entries(current.modifiedFiles).sort(([a], [b]) => a.localeCompare(b))
    );
    const sortedDeleted = [...current.deletedFiles].sort();
    const digest = crypto
      .createHash("sha256")
      .update(JSON.stringify({ modifiedFiles: sortedModified, deletedFiles: sortedDeleted }))
      .digest("hex");

    const record = await prisma.workspaceSnapshot.create({
      data: {
        sessionId,
        digest,
        modifiedFiles: sortedModified,
        deletedFiles: sortedDeleted,
      },
    });

    return {
      id: record.id,
      sessionId: record.sessionId,
      digest: record.digest,
      modifiedFiles: sortedModified,
      deletedFiles: sortedDeleted,
      createdAt: record.createdAt,
    };
  }

  async getSnapshot(snapshotId: string): Promise<FrozenSnapshot | null> {
    const record = await prisma.workspaceSnapshot.findUnique({
      where: { id: snapshotId },
    });
    if (!record) return null;

    return {
      id: record.id,
      sessionId: record.sessionId,
      digest: record.digest,
      modifiedFiles: (record.modifiedFiles ?? {}) as Record<string, string>,
      deletedFiles: record.deletedFiles ?? [],
      createdAt: record.createdAt,
    };
  }
}

export const snapshotStore = new PostgresSnapshotStore();
