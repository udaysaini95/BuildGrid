export const MAX_WORKSPACE_DIFF_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_CUSTOM_FILES = 100;
export const MAX_SAFE_LOG_BYTES = 64 * 1024; // 64 KB
export const EVAL_TIMEOUT_SECONDS = 35;

export interface WorkspaceOverlay {
  modifiedFiles: Record<string, string>;
  deletedFiles: string[];
  revision: number;
}

export interface FrozenSnapshot {
  id: string;
  sessionId: string;
  digest: string;
  modifiedFiles: Record<string, string>;
  deletedFiles: string[];
  createdAt: Date;
}

/**
 * Storage abstraction allowing Postgres JSONB sparse diffs in MVP
 * and drop-in migration to S3 / Cloudflare R2 at scale.
 */
export interface SnapshotStore {
  getWorkingState(sessionId: string): Promise<WorkspaceOverlay | null>;
  saveWorkingState(
    sessionId: string,
    overlay: WorkspaceOverlay,
    expectedRevision: number
  ): Promise<WorkspaceOverlay>;
  freezeSnapshot(sessionId: string): Promise<FrozenSnapshot>;
  getSnapshot(snapshotId: string): Promise<FrozenSnapshot | null>;
}

export function calculateOverlayBytes(
  modifiedFiles: Record<string, string>,
  deletedFiles: string[]
): number {
  let bytes = 0;
  for (const [filePath, content] of Object.entries(modifiedFiles)) {
    bytes += Buffer.byteLength(filePath, "utf8") + Buffer.byteLength(content, "utf8");
  }
  for (const deleted of deletedFiles) {
    bytes += Buffer.byteLength(deleted, "utf8");
  }
  return bytes;
}
