"use client";

import { ArrowRight, CheckCircle2, Clock, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AssessmentPreviewCard } from "@/components/AssessmentPreviewCard";
import { useAuth } from "@/context/AuthContext";
import { DIFFICULTY_RANK, getDifficultyBadge } from "@/lib/difficulty";

interface UserAttempt {
  id: string;
  attemptNumber: number;
  status: string;
  finalPassedCount: number | null;
  finalTotalCount: number | null;
}

interface CatalogAssessment {
  id: string;
  slug: string;
  title: string;
  description: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  stackTags: string[];
  durationSec: number;
  maxAttempts: number;
  runCooldownSec: number;
  hasPreviewSupport: boolean;
  previewImageUrl?: string | null;
  testCount: number;
  userAttempts: UserAttempt[];
}

const FILTER_OPTIONS: Array<{ value: "ALL" | "EASY" | "MEDIUM" | "HARD"; label: string }> = [
  { value: "ALL", label: "All" },
  { value: "EASY", label: "Easy" },
  { value: "MEDIUM", label: "Medium" },
  { value: "HARD", label: "Hard" },
];

export default function AssessmentsPage() {
  const { apiFetch, isLoading: authLoading } = useAuth();
  const [items, setItems] = useState<CatalogAssessment[]>([]);
  const [difficultyFilter, setDifficultyFilter] = useState<"ALL" | "EASY" | "MEDIUM" | "HARD">("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    let active = true;
    void (async () => {
      try {
        const res = await apiFetch<{ assessments: CatalogAssessment[] }>("/api/assessments");
        if (active) setItems(res.assessments);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load assessments");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [apiFetch, authLoading]);

  const filteredItems = (
    difficultyFilter === "ALL"
      ? items
      : items.filter((item) => item.difficulty === difficultyFilter)
  )
    .slice()
    .sort(
      (a, b) =>
        DIFFICULTY_RANK[a.difficulty] - DIFFICULTY_RANK[b.difficulty] ||
        a.durationSec - b.durationSec ||
        a.testCount - b.testCount ||
        a.title.localeCompare(b.title)
    );

  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="mb-7 flex flex-col justify-between gap-4 border-b border-zinc-800/80 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Assessments</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Timed repository debugging and implementation challenges.
          </p>
        </div>

        {items.length > 1 ? (
          <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-[#0d0f13] p-1">
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setDifficultyFilter(opt.value)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  difficultyFilter === opt.value
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {loading || authLoading ? (
        <div className="flex h-52 items-center justify-center rounded-xl border border-zinc-800/80 bg-[#0c0e12]">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
        </div>
      ) : error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          {error}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-zinc-800/80 bg-[#0c0e12] p-10 text-center">
          <p className="text-sm font-medium text-zinc-200">No published assessments</p>
          <p className="mt-1 font-mono text-xs text-zinc-500">npm run seed:moviedb</p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredItems.map((item) => {
            const diff = getDifficultyBadge(item.difficulty);
            const activeAttempt = item.userAttempts.find((a) => a.status === "ACTIVE");
            const remainingAttempts = Math.max(0, item.maxAttempts - item.userAttempts.length);
            const bestPassed = item.userAttempts.reduce<number | null>((best, a) => {
              if (a.finalPassedCount === null) return best;
              return best === null ? a.finalPassedCount : Math.max(best, a.finalPassedCount);
            }, null);

            return (
              <article
                key={item.id}
                className="group grid overflow-hidden rounded-xl border border-zinc-800/85 bg-[#0c0e12] transition-colors duration-200 hover:border-zinc-700 lg:grid-cols-12"
              >
                <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-7">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`rounded px-2 py-0.5 text-[11px] font-medium ${diff.className}`}
                        >
                          {diff.label}
                        </span>
                        <span className="text-zinc-600">·</span>
                        <span className="text-zinc-400">{item.stackTags.join(" · ")}</span>
                      </div>

                      {activeAttempt ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-300">
                          <Clock className="h-3.5 w-3.5" />
                          Attempt #{activeAttempt.attemptNumber} active
                        </span>
                      ) : bestPassed !== null ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Best {bestPassed}/{item.testCount}
                        </span>
                      ) : null}
                    </div>

                    <h2 className="mt-3 text-lg font-semibold tracking-tight text-zinc-100">
                      <Link
                        href={`/assessments/${item.slug}`}
                        className="transition-colors hover:text-emerald-400"
                      >
                        {item.title}
                      </Link>
                    </h2>

                    <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                      {item.description}
                    </p>
                  </div>

                  <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800/70 pt-4">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                      <span>{Math.round(item.durationSec / 60)} min</span>
                      <span>·</span>
                      <span>{item.testCount} tests</span>
                      <span>·</span>
                      <span>
                        {remainingAttempts} of {item.maxAttempts} attempts left
                      </span>
                    </div>

                    <Link
                      href={`/assessments/${item.slug}`}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
                    >
                      {activeAttempt ? "Resume" : "Open Challenge"}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>

                <div className="flex items-center border-t border-zinc-800/70 bg-[#090b0f] p-4 lg:col-span-5 lg:border-l lg:border-t-0">
                  <Link
                    href={`/assessments/${item.slug}`}
                    className="block w-full focus:outline-none"
                  >
                    <AssessmentPreviewCard
                      slug={item.slug}
                      title={item.title}
                      previewImageUrl={item.previewImageUrl}
                      hasPreviewSupport={item.hasPreviewSupport}
                    />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </main>
  );
}
