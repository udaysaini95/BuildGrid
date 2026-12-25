"use client";

import { Clock, Layers, Loader2, Shield, Terminal } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";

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
}

export default function AssessmentsPage() {
  const { apiFetch } = useAuth();
  const [items, setItems] = useState<CatalogAssessment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await apiFetch<{ assessments: CatalogAssessment[] }>("/api/assessments");
        if (active) setItems(res.assessments);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load catalog");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [apiFetch]);

  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
            Curated Repository Assessments
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Real Node.js, Express, and MongoDB repositories · 40-min timer · 3 attempts per challenge
          </p>
        </div>
        <Link
          href="/ide-preview"
          className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
        >
          <Terminal className="h-3.5 w-3.5" />
          Open IDE Workspace Shell
        </Link>
      </div>

      {loading ? (
        <div className="flex h-48 items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
        </div>
      ) : error ? (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-5 text-sm text-rose-300">
          {error}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-[#18221D] bg-[#0D1114] p-10 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/10 text-emerald-400">
            <Layers className="h-5 w-5" />
          </div>
          <h2 className="text-base font-semibold text-zinc-100">
            No published assessments yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
            In Milestone 2 we will seed our first curated repository (<code className="text-emerald-300">MovieDB</code>) using <code className="text-emerald-300">buildgrid.json</code>. Meanwhile, explore the live 5-pane Obsidian &amp; Emerald IDE shell.
          </p>
          <Link
            href="/ide-preview"
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
          >
            Preview IDE Shell
          </Link>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex flex-col justify-between rounded-2xl border border-[#18221D] bg-[#0D1114] p-6 transition hover:border-emerald-500/40"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold text-zinc-100">{item.title}</h2>
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                    {item.difficulty}
                  </span>
                </div>
                <p className="mt-2 text-sm text-zinc-400">{item.description}</p>
                <div className="mt-4 flex flex-wrap gap-1.5">
                  {item.stackTags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md border border-[#18221D] bg-[#07090B] px-2 py-0.5 font-mono text-xs text-zinc-300"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-[#18221D] pt-4 text-xs text-zinc-400">
                <div className="flex items-center gap-4">
                  <span className="flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-emerald-400" />
                    {Math.round(item.durationSec / 60)} min
                  </span>
                  <span className="flex items-center gap-1">
                    <Shield className="h-3.5 w-3.5 text-emerald-400" />
                    {item.testCount} tests · {item.maxAttempts} attempts
                  </span>
                </div>
                <Link
                  href="/ide-preview"
                  className="rounded-lg bg-emerald-500 px-3.5 py-1.5 font-semibold text-zinc-950 transition hover:bg-emerald-400"
                >
                  Open
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
