export const EVALUATION_QUEUE_NAME = "buildgrid-evaluation";
export const AUTOSUBMIT_QUEUE_NAME = "buildgrid-autosubmit";

export function evalEventChannel(evaluationRunId: string): string {
  return `eval:events:${evaluationRunId}`;
}

export interface EvalJobPayload {
  evaluationRunId: string;
  sessionId: string;
  snapshotId: string;
  evalType: "VISIBLE_RUN" | "FINAL_SUBMISSION" | "ADMIN_VALIDATION";
  slug: string;
  baseImageRef: string;
  lockedPaths: string[];
  timeoutMs: number;
}

export interface AutoSubmitJobPayload {
  sessionId: string;
}

export type EvalStreamEvent =
  | {
      type: "status";
      evaluationRunId: string;
      status: string;
    }
  | {
      type: "log";
      evaluationRunId: string;
      chunk: string;
    }
  | {
      type: "done";
      evaluationRunId: string;
      status: string;
      passedCount: number;
      totalCount: number;
      durationMs: number | null;
      testResults: Array<{
        title: string;
        status: "PASSED" | "FAILED" | "SKIPPED";
        durationMs: number | null;
        failureSummary: string | null;
      }>;
    };
