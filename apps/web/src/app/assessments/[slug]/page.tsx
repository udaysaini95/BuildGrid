"use client";

import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Play,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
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
        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
      </div>
    );
  }

  if (!assessment) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12">
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-300">
          {error ?? "Assessment not found"}
        </div>
      </main>
    );
  }

  const activeAttempt = assessment.userAttempts.find((a) => a.status === "ACTIVE");
  const attemptsUsed = assessment.userAttempts.length;
  const attemptsExhausted = !activeAttempt && attemptsUsed >= assessment.maxAttempts;

  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <Link
        href="/assessments"
        className="mb-6 inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 transition hover:text-emerald-400"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to Assessments
      </Link>

      <div className="rounded-2xl border border-[#18221D] bg-[#0D1114] p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                {assessment.difficulty}
              </span>
              <span className="font-mono text-xs text-zinc-500">
                {assessment.testCases.length} public test cases
              </span>
            </div>
            <h1 className="mt-2.5 text-2xl font-bold text-zinc-100">{assessment.title}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-400">
              {assessment.description}
            </p>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {assessment.stackTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-[#18221D] bg-[#07090B] px-2.5 py-0.5 font-mono text-xs text-zinc-300"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>

          <div className="shrink-0">
            {!user ? (
              <Link
                href="/login"
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400"
              >
                Sign in to Start
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : (
              <button
                type="button"
                disabled={starting || attemptsExhausted}
                onClick={() => void handleStartOrResume()}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {starting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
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

        {error && (
          <div className="mt-5 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#18221D] bg-[#07090B] p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
              <Clock className="h-3.5 w-3.5" />
              {Math.round(assessment.durationSec / 60)}-Minute Auto-Submit
            </div>
            <p className="mt-1.5 text-xs text-zinc-400">
              Timer starts on click and auto-submits your saved code at 00:00.
            </p>
          </div>
          <div className="rounded-xl border border-[#18221D] bg-[#07090B] p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5" />
              Unlimited Runs ({assessment.runCooldownSec}s cooldown)
            </div>
            <p className="mt-1.5 text-xs text-zinc-400">
              Solve tests in any order. Max {assessment.maxAttempts} attempts per challenge.
            </p>
          </div>
          <div className="rounded-xl border border-[#18221D] bg-[#07090B] p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
              <Lock className="h-3.5 w-3.5" />
              Locked Test Harness
            </div>
            <p className="mt-1.5 text-xs text-zinc-400">
              <code className="text-zinc-300">{assessment.lockedPaths.join(", ")}</code> stay
              read-only. Create new files inside{" "}
              <code className="text-zinc-300">{assessment.creatableRoots.join(", ")}</code>.
            </p>
          </div>
          <div className="rounded-xl border border-[#18221D] bg-[#07090B] p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
              <Bot className="h-3.5 w-3.5" />
              Guarded AI Tutor ({assessment.aiQuota} msgs)
            </div>
            <p className="mt-1.5 text-xs text-zinc-400">
              Explains flows, test briefs, and attached files without giving away patches.
            </p>
          </div>
        </div>

        <div className="mt-8">
          <h2 className="mb-3 text-sm font-semibold text-zinc-100">
            Public Test Cases ({assessment.testCases.length})
          </h2>
          <div className="space-y-2.5">
            {assessment.testCases.map((tc, idx) => (
              <div
                key={tc.id}
                className="flex items-start gap-3 rounded-xl border border-[#18221D] bg-[#07090B] p-4"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500/80" />
                <div>
                  <div className="text-sm font-medium text-zinc-200">
                    {idx + 1}. {tc.title}
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-400">{tc.briefSummary}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
