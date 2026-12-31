import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { MAX_SAFE_LOG_BYTES } from "@buildgrid/shared";

export interface DockerRunRequest {
  evaluationRunId: string;
  baseImageRef: string;
  modifiedFiles: Record<string, string>;
  deletedFiles: string[];
  lockedPaths: string[];
  timeoutMs: number;
  onLogChunk?: (chunk: string) => void;
}

export interface ParsedTestItem {
  title: string;
  status: "PASSED" | "FAILED" | "SKIPPED";
  durationMs: number | null;
  failureSummary: string | null;
}

export interface DockerRunResult {
  terminalStatus: "COMPLETED" | "FAILED_TESTS" | "TIMED_OUT" | "OOM_KILLED" | "INFRA_ERROR";
  durationMs: number;
  safeLogs: string;
  testResults: ParsedTestItem[];
  passedCount: number;
  totalCount: number;
}

interface VitestAssertion {
  title?: string;
  status?: string;
  duration?: number;
  failureMessages?: string[];
}

interface VitestReport {
  testResults?: Array<{
    assertionResults?: VitestAssertion[];
  }>;
}

function truncateUtf8(str: string, maxBytes: number): string {
  const buf = Buffer.from(str, "utf8");
  if (buf.length <= maxBytes) return str;
  return `${buf.subarray(0, maxBytes).toString("utf8")}\n...[logs truncated at 64 KB]`;
}

function sanitizeLogs(rawLogs: string, nonce: string): string {
  const marker = `===BG_RESULT_${nonce}===`;
  const idx = rawLogs.indexOf(marker);
  const withoutResult = idx >= 0 ? rawLogs.slice(0, idx) : rawLogs;
  return truncateUtf8(withoutResult.trim(), MAX_SAFE_LOG_BYTES);
}

function parseVitestReport(report: VitestReport | null): ParsedTestItem[] {
  if (!report?.testResults) return [];
  const items: ParsedTestItem[] = [];
  for (const suite of report.testResults) {
    for (const assertion of suite.assertionResults ?? []) {
      const title = assertion.title ?? "Unnamed test";
      const status =
        assertion.status === "passed"
          ? "PASSED"
          : assertion.status === "failed"
            ? "FAILED"
            : "SKIPPED";
      const rawFail = (assertion.failureMessages ?? []).join("\n").trim();
      const failureSummary = rawFail ? truncateUtf8(rawFail, 2048) : null;
      items.push({
        title,
        status,
        durationMs: typeof assertion.duration === "number" ? Math.round(assertion.duration) : null,
        failureSummary,
      });
    }
  }
  return items;
}

function forceRemoveContainer(containerName: string): Promise<void> {
  return new Promise((resolve) => {
    const rm = spawn("docker", ["rm", "-f", containerName], {
      stdio: "ignore",
      shell: false,
    });
    rm.on("close", () => resolve());
    rm.on("error", () => resolve());
  });
}

export async function runInSandboxContainer(req: DockerRunRequest): Promise<DockerRunResult> {
  const containerName = `bg-eval-${req.evaluationRunId.slice(0, 8)}-${crypto.randomBytes(3).toString("hex")}`;
  const resultNonce = crypto.randomBytes(12).toString("hex");
  const createdEpoch = String(Date.now());
  const startMs = Date.now();

  const args = [
    "run",
    "-i",
    "--name",
    containerName,
    "--label",
    "buildgrid.eval=true",
    "--label",
    `buildgrid.createdAt=${createdEpoch}`,
    "--user",
    "1000:1000",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--network=none",
    "--pids-limit=256",
    "--memory=1280m",
    "--cpus=1",
    "--read-only",
    "--tmpfs",
    "/work:rw,exec,nosuid,nodev,size=256m,uid=1000,gid=1000",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=640m,uid=1000,gid=1000",
    req.baseImageRef,
    "node",
    "/opt/buildgrid/run-eval.mjs",
  ];

  let combinedOut = "";
  let hostTimedOut = false;

  try {
    const exitCode = await new Promise<number>((resolve, reject) => {
      const child = spawn("docker", args, {
        stdio: ["pipe", "pipe", "pipe"],
        shell: false,
      });

      const watchdog = setTimeout(() => {
        hostTimedOut = true;
        void forceRemoveContainer(containerName);
        child.kill("SIGKILL");
      }, req.timeoutMs + 10000);

      let markerReached = false;
      const startMarker = `===BG_RESULT_${resultNonce}===`;

      child.stdout.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        combinedOut += text;
        if (!markerReached) {
          const markerPos = text.indexOf(startMarker);
          if (markerPos >= 0) {
            markerReached = true;
            const safeSlice = text.slice(0, markerPos);
            if (safeSlice) req.onLogChunk?.(safeSlice);
          } else {
            req.onLogChunk?.(text);
          }
        }
      });

      child.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        combinedOut += text;
        if (!markerReached) req.onLogChunk?.(text);
      });

      child.on("error", (err) => {
        clearTimeout(watchdog);
        reject(err);
      });

      child.on("close", (code) => {
        clearTimeout(watchdog);
        resolve(typeof code === "number" ? code : 1);
      });

      const stdinPayload = JSON.stringify({
        modifiedFiles: req.modifiedFiles,
        deletedFiles: req.deletedFiles,
        lockedPaths: req.lockedPaths,
        timeoutMs: req.timeoutMs,
        resultNonce,
      });
      child.stdin.write(stdinPayload);
      child.stdin.end();
    });

    const durationMs = Date.now() - startMs;
    const safeLogs = sanitizeLogs(combinedOut, resultNonce);

    if (hostTimedOut) {
      return {
        terminalStatus: "TIMED_OUT",
        durationMs,
        safeLogs: safeLogs || "Execution timed out inside sandbox container.",
        testResults: [],
        passedCount: 0,
        totalCount: 0,
      };
    }

    if (exitCode === 137) {
      return {
        terminalStatus: "OOM_KILLED",
        durationMs,
        safeLogs: safeLogs || "Container exceeded 512 MB memory limit (exit 137).",
        testResults: [],
        passedCount: 0,
        totalCount: 0,
      };
    }

    const startTag = `===BG_RESULT_${resultNonce}===`;
    const endTag = `===BG_END_${resultNonce}===`;
    const sIdx = combinedOut.indexOf(startTag);
    const eIdx = combinedOut.indexOf(endTag);

    if (sIdx < 0 || eIdx < 0) {
      return {
        terminalStatus: "INFRA_ERROR",
        durationMs,
        safeLogs: safeLogs || `Sandbox harness exited unexpectedly (code ${exitCode}).`,
        testResults: [],
        passedCount: 0,
        totalCount: 0,
      };
    }

    const rawJson = combinedOut.slice(sIdx + startTag.length, eIdx).trim();
    const parsed = JSON.parse(rawJson) as {
      exitCode: number;
      timedOut: boolean;
      durationMs: number;
      report: VitestReport | null;
    };

    if (parsed.timedOut) {
      return {
        terminalStatus: "TIMED_OUT",
        durationMs: parsed.durationMs,
        safeLogs: safeLogs || `Test run timed out after ${Math.round(req.timeoutMs / 1000)}s.`,
        testResults: [],
        passedCount: 0,
        totalCount: 0,
      };
    }

    const testResults = parseVitestReport(parsed.report);
    const passedCount = testResults.filter((t) => t.status === "PASSED").length;
    const totalCount = testResults.length;

    if (totalCount === 0 && parsed.exitCode !== 0) {
      return {
        terminalStatus: "FAILED_TESTS",
        durationMs: parsed.durationMs,
        safeLogs: safeLogs || "Test suite failed before producing test results (check syntax/imports).",
        testResults: [],
        passedCount: 0,
        totalCount: 0,
      };
    }

    return {
      terminalStatus: passedCount === totalCount && totalCount > 0 ? "COMPLETED" : "FAILED_TESTS",
      durationMs: parsed.durationMs,
      safeLogs,
      testResults,
      passedCount,
      totalCount,
    };
  } catch (err) {
    return {
      terminalStatus: "INFRA_ERROR",
      durationMs: Date.now() - startMs,
      safeLogs: err instanceof Error ? err.message : "Docker runner failed",
      testResults: [],
      passedCount: 0,
      totalCount: 0,
    };
  } finally {
    await forceRemoveContainer(containerName);
  }
}
