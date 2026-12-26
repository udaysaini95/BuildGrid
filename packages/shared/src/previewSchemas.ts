import { z } from "zod";

export const PreviewStatusEnum = z.enum([
  "SLEEPING",
  "WAKING",
  "RUNNING",
  "ERROR",
]);
export type PreviewRuntimeStatus = z.infer<typeof PreviewStatusEnum>;

export interface PreviewStatusPayload {
  supported: boolean;
  status: PreviewRuntimeStatus;
  previewToken: string | null;
  previewUrl: string | null;
  initialRoute: string | null;
  lastSyncedRevision: number | null;
  idleExpiresAt: string | null;
  idleSecondsRemaining: number;
  errorMessage: string | null;
}
