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

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <Link
          href={`/assessments/${result.assessment.slug}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 transition hover:text-emerald-400"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to {result.assessment.title}
        </Link>
        <Link
          href="/profile"
          className="rounded-lg border border-[#18221D] bg-[#0D1114] px-3 py-1.5 text-xs font-medium text-zinc-300 hover:border-emerald-500/40"
        >
          View Profile History
        </Link>
      </div>

      {/* Score Banner */}
      <section className="rounded-2xl border border-[#18221D] bg-[#0D1114] p-7">
        {evaluating ? (
          <div className="flex flex-col items-center py-6 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
            <h1 className="mt-4 text-xl font-bold text-zinc-100">
              Grading Final Submission...
            </h1>
            <p className="mt-1 font-mono text-xs text-emerald-400">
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
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry Evaluation
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs text-emerald-300">
                  Attempt {result.session.attemptNumber} / {result.session.maxAttempts}
                </span>
                <span className="rounded-full border border-[#18221D] bg-[#07090B] px-2.5 py-0.5 font-mono text-xs text-zinc-400">
                  {result.session.submissionReason === "AUTO_TIMEOUT"
                    ? "40:00 Auto-Submitted"
                    : "Manual Submit"}
                </span>
              </div>
              <h1 className="mt-3 text-2xl font-bold text-zinc-100">{result.assessment.title}</h1>
              {result.session.submittedAt && (
                <p className="mt-1 flex items-center gap-1.5 font-mono text-xs text-zinc-500">
                  <Clock className="h-3.5 w-3.5" />
                  Submitted {new Date(result.session.submittedAt).toLocaleString()}
                </p>
              )}
            </div>

            <div className="flex items-center gap-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-6 py-4">
              <Trophy className="h-7 w-7 text-emerald-400" />
              <div>
                <div className="font-mono text-3xl font-bold text-emerald-300">
                  {passed} / {total}
                </div>
                <div className="font-mono text-xs text-emerald-400/80">{pct}% passed</div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Test Results + Sanitized Logs */}
      {result.finalRun && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <section className="rounded-2xl border border-[#18221D] bg-[#0D1114] p-6">
            <h2 className="mb-4 text-sm font-semibold text-zinc-100">
              Test Case Results ({result.finalRun.passedCount}/{result.finalRun.totalCount})
            </h2>
            <div className="space-y-2.5">
              {result.finalRun.testResults.map((tr) => (
                <div
                  key={tr.id}
                  className="rounded-xl border border-[#18221D] bg-[#07090B] p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-medium text-zinc-200">
                      {tr.status === "PASSED" ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <XCircle className="h-4 w-4 text-rose-400" />
                      )}
                      {tr.title}
                    </span>
                    {tr.durationMs !== null && (
                      <span className="font-mono text-xs text-zinc-500">{tr.durationMs}ms</span>
                    )}
                  </div>
                  {tr.failureSummary && (
                    <pre className="mt-2 max-h-36 overflow-auto rounded border border-[#18221D] bg-[#0D1114] p-2.5 font-mono text-[11px] text-rose-300">
                      {tr.failureSummary}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border border-[#18221D] bg-[#0D1114] p-6">
            <h2 className="mb-4 text-sm font-semibold text-zinc-100">Sandbox Output Logs</h2>
            <pre className="h-80 overflow-auto rounded-xl border border-[#18221D] bg-[#07090B] p-4 font-mono text-xs leading-relaxed text-zinc-300">
              {result.finalRun.safeLogs || "No console output recorded."}
            </pre>
          </section>
        </div>
      )}

      {/* Read-only Code Review */}
      <section className="mt-6 rounded-2xl border border-[#18221D] bg-[#0D1114] p-6">
        <h2 className="mb-4 text-sm font-semibold text-zinc-100">Submitted Code (Read-Only)</h2>
        <div className="grid gap-4 lg:grid-cols-4">
          <div className="space-y-1 font-mono text-xs lg:col-span-1">
            {result.files.map((f) => (
              <button
                key={f.path}
                type="button"
                onClick={() => setSelectedFile(f.path)}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition ${
                  activeCodeFile?.path === f.path
                    ? "bg-emerald-500/12 text-emerald-300"
                    : "text-zinc-400 hover:bg-[#12181D]"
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
          <pre className="max-h-96 overflow-auto rounded-xl border border-[#18221D] bg-[#07090B] p-4 font-mono text-xs leading-relaxed text-zinc-200 lg:col-span-3">
            {activeCodeFile?.content ?? ""}
          </pre>
        </div>
      </section>
    </main>
  );
}
