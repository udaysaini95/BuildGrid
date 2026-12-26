"use client";

import { ArrowRight, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";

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
  testCount: number;
  userAttempts: UserAttempt[];
}

export default function AssessmentsPage() {
  const { apiFetch, isLoading: authLoading } = useAuth();
  const [items, setItems] = useState<CatalogAssessment[]>([]);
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

  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="mb-6 flex items-baseline justify-between border-b border-[#202328] pb-4">
        <div>
          <h1 className="text-lg font-semibold text-zinc-100">Assessments</h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            40-minute timed repository challenges · up to 3 attempts
          </p>
        </div>
        <Link
          href="/ide-preview"
          className="font-mono text-xs text-zinc-400 transition hover:text-zinc-200"
        >
          IDE sandbox &rarr;
        </Link>
      </div>

      {loading || authLoading ? (
        <div className="flex h-44 items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
        </div>
      ) : error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          {error}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-[#202328] bg-[#101114] p-8 text-center">
          <p className="text-sm font-medium text-zinc-200">No published assessments</p>
          <p className="mt-1 font-mono text-xs text-zinc-500">npm run seed:moviedb</p>
        </div>
      ) : (
        <div className="divide-y divide-[#202328] rounded-lg border border-[#202328] bg-[#101114]">
          {items.map((item) => {
            const activeAttempt = item.userAttempts.find((a) => a.status === "ACTIVE");
            const remainingAttempts = Math.max(0, item.maxAttempts - item.userAttempts.length);

            return (
              <div
                key={item.id}
                className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-sm font-semibold text-zinc-100">{item.title}</h2>
                    <span className="font-mono text-[11px] text-emerald-400">
                      {item.difficulty}
                    </span>
                    {item.hasPreviewSupport ? (
                      <span className="font-mono text-[11px] text-zinc-500">live-preview</span>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{item.description}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-zinc-500">
                    <span>{item.stackTags.join(" / ")}</span>
                    <span>·</span>
                    <span>{Math.round(item.durationSec / 60)} min</span>
                    <span>·</span>
                    <span>{item.testCount} tests</span>
                    <span>·</span>
                    <span>
                      {remainingAttempts}/{item.maxAttempts} attempts left
                    </span>
                  </div>
                </div>

                <Link
                  href={`/assessments/${item.slug}`}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
                >
                  {activeAttempt ? "Resume" : "Open"}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
