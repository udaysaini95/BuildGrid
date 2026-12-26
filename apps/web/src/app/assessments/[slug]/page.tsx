"use client";

import { AlertCircle, ArrowLeft, ArrowRight, Loader2, Play } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AssessmentPreviewCard } from "@/components/AssessmentPreviewCard";
import { useAuth } from "@/context/AuthContext";

interface TestCaseBrief {
  id: string;
  externalId: string;
  title: string;
  briefSummary: string;
}

interface UserAttempt {
  id: string;
  attemptNumber: number;
  status: string;
  startedAt: string;
  finalPassedCount: number | null;
  finalTotalCount: number | null;
}

interface AssessmentDetail {
  id: string;
  slug: string;
  title: string;
  description: string;
  difficulty: string;
  stackTags: string[];
  durationSec: number;
  maxAttempts: number;
  runCooldownSec: number;
  aiQuota: number;
  lockedPaths: string[];
  creatableRoots: string[];
  hasPreviewSupport?: boolean;
  previewImageUrl?: string | null;
  testCases: TestCaseBrief[];
  userAttempts: UserAttempt[];
}

export default function AssessmentBriefPage() {
  const params = useParams<{ slug: string }>();
  const router = useRouter();
  const { user, isLoading: authLoading, apiFetch } = useAuth();

  const [assessment, setAssessment] = useState<AssessmentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading || !params?.slug) return;
    let active = true;
    void (async () => {
      try {
        const data = await apiFetch<{ assessment: AssessmentDetail }>(
          `/api/assessments/${params.slug}`
        );
        if (active) setAssessment(data.assessment);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load assessment");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [params?.slug, apiFetch, authLoading]);

  async function handleStartOrResume() {
    if (!assessment) return;
    setStarting(true);
    setError(null);
    try {
      const res = await apiFetch<{ sessionId: string }>(
        `/api/assessments/${assessment.id}/sessions`,
        { method: "POST" }
      );
      router.push(`/sessions/${res.sessionId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start assessment session");
      setStarting(false);
    }
  }

  if (loading || authLoading) {
    return (
      <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
      </div>
    );
  }

  if (!assessment) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          {error ?? "Assessment not found"}
        </div>
      </main>
    );
  }

  const activeAttempt = assessment.userAttempts.find((a) => a.status === "ACTIVE");
  const attemptsUsed = assessment.userAttempts.length;
  const attemptsExhausted = !activeAttempt && attemptsUsed >= assessment.maxAttempts;

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <Link
        href="/assessments"
        className="mb-5 inline-flex items-center gap-1.5 text-xs text-zinc-400 transition hover:text-zinc-200"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Assessments
      </Link>

      <div className="overflow-hidden rounded-xl border border-[#1d2027] bg-[#0e1014] p-6">
        <div className="grid items-center gap-6 border-b border-[#1d2027] pb-6 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-500">
              <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                {assessment.difficulty}
              </span>
              <span>·</span>
              <span>{assessment.stackTags.join(" / ")}</span>
            </div>

            <h1 className="mt-2.5 text-2xl font-semibold tracking-tight text-zinc-100">
              {assessment.title}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">{assessment.description}</p>

            <div className="mt-5">
              {!user ? (
                <Link
                  href="/login"
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
                >
                  Sign in to Start
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              ) : (
                <button
                  type="button"
                  disabled={starting || attemptsExhausted}
                  onClick={() => void handleStartOrResume()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {starting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  {activeAttempt
                    ? `Resume Attempt #${activeAttempt.attemptNumber}`
                    : attemptsExhausted
                      ? `All ${assessment.maxAttempts} Attempts Used`
                      : `Start Attempt #${attemptsUsed + 1}`}
                </button>
              )}
            </div>
          </div>

          <div className="group lg:col-span-5">
            <AssessmentPreviewCard
              slug={assessment.slug}
              title={assessment.title}
              previewImageUrl={assessment.previewImageUrl}
              hasPreviewSupport={assessment.hasPreviewSupport}
            />
          </div>
        </div>

        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <dl className="mt-5 grid gap-4 border-b border-[#1d2027] pb-5 font-mono text-xs sm:grid-cols-4">
          <div>
            <dt className="text-[11px] text-zinc-500">Time Limit</dt>
            <dd className="mt-0.5 text-zinc-200">
              {Math.round(assessment.durationSec / 60)} min (auto-submit)
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-zinc-500">Runs &amp; Attempts</dt>
            <dd className="mt-0.5 text-zinc-200">
              {assessment.runCooldownSec}s cooldown · {attemptsUsed}/{assessment.maxAttempts} used
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-zinc-500">Creatable Roots</dt>
            <dd className="mt-0.5 text-zinc-200">{assessment.creatableRoots.join(", ")}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-zinc-500">AI Quota</dt>
            <dd className="mt-0.5 text-zinc-200">{assessment.aiQuota} messages</dd>
          </div>
        </dl>

        <div className="mt-5">
          <h2 className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            Public Test Cases ({assessment.testCases.length})
          </h2>
          <div className="divide-y divide-[#1d2027] rounded-lg border border-[#1d2027] bg-[#09090b]">
            {assessment.testCases.map((tc, idx) => (
              <div key={tc.id} className="px-4 py-3">
                <div className="text-xs font-medium text-zinc-200">
                  {idx + 1}. {tc.title}
                </div>
                <p className="mt-0.5 text-xs text-zinc-500">{tc.briefSummary}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
