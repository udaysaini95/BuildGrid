"use client";

import { ArrowRight, CheckCircle2, Clock, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AssessmentPreviewCard } from "@/components/AssessmentPreviewCard";
import { useAuth } from "@/context/AuthContext";

interface UserAttempt {
  id: string;
  attemptNumber: number;
  status: string;
  finalPassedCount: number | null;
  finalTotalCount: number | null;
}

interface TestCaseSummary {
  id: string;
  externalId: string;
  title: string;
  briefSummary: string;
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
  testCases?: TestCaseSummary[];
  userAttempts: UserAttempt[];
}

const DIFFICULTY_STYLES: Record<CatalogAssessment["difficulty"], string> = {
  EASY: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  MEDIUM: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  HARD: "border-rose-500/30 bg-rose-500/10 text-rose-300",
};

const DIFFICULTY_RANK: Record<CatalogAssessment["difficulty"], number> = {
  EASY: 0,
  MEDIUM: 1,
  HARD: 2,
};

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
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <div className="mb-8 flex flex-col justify-between gap-4 border-b border-[#1d2027] pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
            Assessments
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            40-minute timed repository challenges inside isolated Docker &amp; MongoDB sandboxes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {items.length > 1 ? (
            <div className="flex items-center gap-1 rounded-md border border-[#22262e] bg-[#0e1014] p-1">
              {(["ALL", "EASY", "MEDIUM", "HARD"] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setDifficultyFilter(level)}
                  className={`rounded px-2.5 py-1 font-mono text-[11px] transition ${
                    difficultyFilter === level
                      ? "bg-white/[0.08] text-zinc-100"
                      : "text-zinc-500 hover:text-zinc-300"
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>
          ) : null}

          <Link
            href="/ide-preview"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#22262e] bg-[#101216] px-3 py-1.5 font-mono text-xs text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-100"
          >
            UI Demo &rarr;
          </Link>
        </div>
      </div>

      {loading || authLoading ? (
        <div className="flex h-56 items-center justify-center rounded-xl border border-[#1d2027] bg-[#0e1014]">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
        </div>
      ) : error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          {error}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-xl border border-[#1d2027] bg-[#0e1014] p-10 text-center">
          <p className="text-sm font-medium text-zinc-200">No published assessments</p>
          <p className="mt-1 font-mono text-xs text-zinc-500">npm run seed:moviedb</p>
        </div>
      ) : (
        <div className="space-y-5">
          {filteredItems.map((item, idx) => {
            const activeAttempt = item.userAttempts.find((a) => a.status === "ACTIVE");
            const remainingAttempts = Math.max(0, item.maxAttempts - item.userAttempts.length);
            const bestPassed = item.userAttempts.reduce<number | null>((best, a) => {
              if (a.finalPassedCount === null) return best;
              return best === null ? a.finalPassedCount : Math.max(best, a.finalPassedCount);
            }, null);
            const previewTests = (item.testCases ?? []).slice(0, 3);
            const extraTests = Math.max(0, item.testCount - previewTests.length);

            return (
              <article
                key={item.id}
                className="group grid overflow-hidden rounded-xl border border-[#1d2027] bg-[#0e1014] transition duration-200 hover:border-emerald-500/35 lg:grid-cols-12"
              >
                {/* Left Details Column */}
                <div className="flex flex-col justify-between p-6 lg:col-span-7">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-zinc-500">
                        {String(idx + 1).padStart(2, "0")}.
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${DIFFICULTY_STYLES[item.difficulty]}`}
                      >
                        {item.difficulty}
                      </span>
                      {item.hasPreviewSupport ? (
                        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#222731] bg-[#14171d] px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                          Live App Preview
                        </span>
                      ) : null}
                      {activeAttempt ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                          <Clock className="h-3 w-3" />
                          Attempt #{activeAttempt.attemptNumber} Active
                        </span>
                      ) : bestPassed !== null ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          Best {bestPassed}/{item.testCount}
                        </span>
                      ) : null}
                    </div>

                    <h2 className="mt-3 text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl">
                      <Link
                        href={`/assessments/${item.slug}`}
                        className="transition hover:text-emerald-300"
                      >
                        {item.title}
                      </Link>
                    </h2>

                    <p className="mt-2 text-[13px] leading-relaxed text-zinc-400">
                      {item.description}
                    </p>

                    {/* Stack tags */}
                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {item.stackTags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md border border-[#22262e] bg-[#14171c] px-2.5 py-0.5 font-mono text-[11px] text-zinc-300"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>

                    {/* Key test coverage chips */}
                    {previewTests.length > 0 ? (
                      <div className="mt-4 flex flex-wrap items-center gap-1.5">
                        {previewTests.map((tc) => (
                          <span
                            key={tc.id}
                            className="max-w-[210px] truncate rounded border border-[#1d222b] bg-[#0a0c10] px-2 py-0.5 text-[11px] text-zinc-400"
                          >
                            {tc.title}
                          </span>
                        ))}
                        {extraTests > 0 ? (
                          <span className="font-mono text-[11px] text-zinc-500">
                            +{extraTests} more
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {/* Card Footer Metrics + Action */}
                  <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[#191d24] pt-4">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-zinc-500">
                      <span>{Math.round(item.durationSec / 60)} min</span>
                      <span>·</span>
                      <span>{item.testCount} tests</span>
                      <span>·</span>
                      <span>
                        {remainingAttempts}/{item.maxAttempts} attempts left
                      </span>
                    </div>

                    <Link
                      href={`/assessments/${item.slug}`}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
                    >
                      {activeAttempt ? "Resume Attempt" : "Open Challenge"}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>

                {/* Right Frontend App Preview Column */}
                <div className="flex items-center border-t border-[#191d24] bg-[#0a0c10] p-4 sm:p-5 lg:col-span-5 lg:border-l lg:border-t-0">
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
