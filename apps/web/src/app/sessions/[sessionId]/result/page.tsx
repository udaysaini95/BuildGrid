"use client";

import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileCode2,
  Loader2,
  RotateCcw,
  Trophy,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { getDifficultyBadge } from "@/lib/difficulty";
import { streamEvaluationRun } from "@/lib/sseClient";

interface ResultPayload {
  session: {
    id: string;
    status: string;
    attemptNumber: number;
    maxAttempts: number;
    startedAt: string;
    submittedAt: string | null;
    submissionReason: "MANUAL" | "AUTO_TIMEOUT" | null;
    finalPassedCount: number | null;
    finalTotalCount: number;
  };
  assessment: {
    id: string;
    slug: string;
    title: string;
    difficulty: string;
    stackTags: string[];
  };
  finalRun: {
    id: string;
    status: string;
    passedCount: number;
    totalCount: number;
    durationMs: number | null;
    safeLogs: string | null;
    testResults: Array<{
      id: string;
      title: string;
      status: "PASSED" | "FAILED" | "SKIPPED";
      durationMs: number | null;
      failureSummary: string | null;
    }>;
  } | null;
  files: Array<{ path: string; content: string; locked: boolean; isModified: boolean }>;
}

export default function SessionResultPage() {
  const params = useParams<{ sessionId: string }>();
  const router = useRouter();
  const { user, accessToken, isLoading: authLoading, apiFetch, refreshSession } = useAuth();

  const [result, setResult] = useState<ResultPayload | null>(null);
  const [livePhase, setLivePhase] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<string>("");
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = accessToken;

  const loadResult = useCallback(async () => {
    if (!params?.sessionId) return;
    try {
      const payload = await apiFetch<ResultPayload>(`/api/sessions/${params.sessionId}/result`);
      setResult(payload);
      const firstModified =
        payload.files.find((f) => f.isModified) ?? payload.files[0];
      if (firstModified) setSelectedFile((prev) => prev || firstModified.path);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load result");
    }
  }, [apiFetch, params?.sessionId]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    void loadResult();
  }, [authLoading, user, loadResult, router]);

  // If final evaluation is still running, stream SSE until done
  useEffect(() => {
    if (!result?.finalRun) return;
    const status = result.session.status;
    if (status !== "SUBMITTING" && status !== "EVALUATING_FINAL") return;

    const ctrl = new AbortController();
    setLivePhase(result.finalRun.status);

    void streamEvaluationRun(
      result.finalRun.id,
      () => tokenRef.current,
      refreshSession,
      (ev) => {
        if (ev.type === "status") setLivePhase(ev.status);
        if (ev.type === "done") {
          setLivePhase(null);
          void loadResult();
        }
      },
      ctrl.signal
    ).catch(() => {
      // Fallback reload after short delay if SSE interrupted
      setTimeout(() => void loadResult(), 1500);
    });

    return () => ctrl.abort();
  }, [result?.finalRun, result?.session.status, loadResult, refreshSession]);

  async function handleRetryEvaluation() {
    if (!params?.sessionId) return;
    setRetrying(true);
    try {
      await apiFetch(`/api/sessions/${params.sessionId}/submit/retry`, { method: "POST" });
      await loadResult();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setRetrying(false);
    }
  }

  if (authLoading || (!result && !error)) {
    return (
      <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
      </div>
    );
  }

  if (error || !result) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12">
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-300">
          {error ?? "Result unavailable"}
        </div>
      </main>
    );
  }

  const evaluating =
    result.session.status === "SUBMITTING" || result.session.status === "EVALUATING_FINAL";
  const passed = result.session.finalPassedCount ?? result.finalRun?.passedCount ?? 0;
  const total = result.session.finalTotalCount || result.finalRun?.totalCount || 0;
  const pct = total > 0 ? Math.round((passed / total) * 100) : 0;
  const activeCodeFile = result.files.find((f) => f.path === selectedFile) ?? result.files[0];
  const diff = getDifficultyBadge(result.assessment.difficulty);

  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <Link
          href={`/assessments/${result.assessment.slug}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to {result.assessment.title}
        </Link>
        <Link
          href="/profile"
          className="rounded-md border border-zinc-800 bg-[#0c0e12] px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-700 hover:text-zinc-100"
        >
          Attempt history
        </Link>
      </div>

      {/* Score Banner */}
      <section className="rounded-xl border border-zinc-800/85 bg-[#0c0e12] p-6">
        {evaluating ? (
          <div className="flex flex-col items-center py-6 text-center">
            <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
            <h1 className="mt-4 text-lg font-semibold text-zinc-100">
              Grading Final Submission...
            </h1>
            <p className="mt-1 font-mono text-xs text-zinc-400">
              Stage: {livePhase ?? "QUEUED"}
            </p>
          </div>
        ) : result.session.status === "FAILED_EVALUATION" ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3 text-rose-300">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <h1 className="text-lg font-semibold">Evaluation encountered an infrastructure error</h1>
                <p className="mt-1 text-xs text-zinc-400">
                  Your submitted code is safely preserved. Click retry to re-run final grading.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetryEvaluation()}
              className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry Evaluation
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${diff.className}`}>
                  {diff.label}
                </span>
                <span className="text-zinc-600">·</span>
                <span>
                  Attempt {result.session.attemptNumber} of {result.session.maxAttempts}
                </span>
                <span className="text-zinc-600">·</span>
                <span>
                  {result.session.submissionReason === "AUTO_TIMEOUT"
                    ? "Auto-submitted"
                    : "Manual submit"}
                </span>
              </div>
              <h1 className="mt-2.5 text-2xl font-semibold tracking-tight text-zinc-100">
                {result.assessment.title}
              </h1>
              {result.session.submittedAt && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-zinc-500">
                  <Clock className="h-3.5 w-3.5" />
                  Submitted{" "}
                  {new Date(result.session.submittedAt).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </p>
              )}
            </div>

            <div className="flex items-center gap-4 rounded-lg border border-zinc-800 bg-[#09090b] px-5 py-3.5">
              <Trophy className="h-6 w-6 text-emerald-400" />
              <div>
                <div className="font-mono text-2xl font-semibold tabular-nums text-zinc-100">
                  {passed} / {total}
                </div>
                <div className="text-xs text-emerald-400">{pct}% passed</div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Test Results + Sanitized Logs */}
      {result.finalRun && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-zinc-800/85 bg-[#0c0e12] p-6">
            <h2 className="mb-4 text-sm font-semibold text-zinc-100">
              Test Case Results ({result.finalRun.passedCount}/{result.finalRun.totalCount})
            </h2>
            <div className="space-y-2">
              {result.finalRun.testResults.map((tr) => (
                <div
                  key={tr.id}
                  className="rounded-lg border border-zinc-800/80 bg-[#09090b] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex items-start gap-2 text-xs font-medium leading-snug text-zinc-200">
                      {tr.status === "PASSED" ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                      )}
                      {tr.title}
                    </span>
                    {tr.durationMs !== null && (
                      <span className="shrink-0 font-mono text-[11px] text-zinc-500">
                        {tr.durationMs}ms
                      </span>
                    )}
                  </div>
                  {tr.failureSummary && (
                    <pre className="mt-2 max-h-36 overflow-auto rounded border border-zinc-800 bg-[#0c0e12] p-2.5 font-mono text-[11px] text-rose-300">
                      {tr.failureSummary}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-zinc-800/85 bg-[#0c0e12] p-6">
            <h2 className="mb-4 text-sm font-semibold text-zinc-100">Output Logs</h2>
            <pre className="h-80 overflow-auto rounded-lg border border-zinc-800/80 bg-[#09090b] p-4 font-mono text-xs leading-relaxed text-zinc-300">
              {result.finalRun.safeLogs || "No console output recorded."}
            </pre>
          </section>
        </div>
      )}

      {/* Read-only Code Review */}
      <section className="mt-6 rounded-xl border border-zinc-800/85 bg-[#0c0e12] p-6">
        <h2 className="mb-4 text-sm font-semibold text-zinc-100">Submitted Code</h2>
        <div className="grid gap-4 lg:grid-cols-4">
          <div className="space-y-1 font-mono text-xs lg:col-span-1">
            {result.files.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => setSelectedFile(f.path)}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition ${
                  activeCodeFile?.path === f.path
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-400 hover:bg-zinc-900"
                }`}
              >
                <span className="flex min-w-0 items-center gap-1.5 truncate">
                  <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{f.path}</span>
                </span>
                {f.isModified && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                )}
              </button>
            ))}
          </div>
          <pre className="max-h-96 overflow-auto rounded-lg border border-zinc-800/80 bg-[#09090b] p-4 font-mono text-xs leading-relaxed text-zinc-200 lg:col-span-3">
            {activeCodeFile?.content ?? ""}
          </pre>
        </div>
      </section>
    </main>
  );
}
