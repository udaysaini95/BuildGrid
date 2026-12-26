"use client";

import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  DatabaseZap,
  FolderGit2,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { ApiClientError } from "@/lib/api";

interface AdminOverviewResponse {
  stats: {
    totalUsers: number;
    activeSessions: number;
    totalRuns: number;
    infraErrorCount: number;
    timedOutCount: number;
    flaggedAiCount: number;
  };
  assessments: Array<{
    id: string;
    status: "DRAFT" | "VALIDATING" | "READY" | "PUBLISHED" | "ARCHIVED";
    publishedAt: string | null;
    updatedAt: string;
    repositoryVersionId: string;
    slug: string;
    title: string;
    difficulty: "EASY" | "MEDIUM" | "HARD";
    stackTags: string[];
    gitUrl: string | null;
    commitSha: string;
    baseImageRef: string;
    templateDir: string;
    validationStatus: "PENDING" | "VALIDATING" | "VALIDATED" | "FAILED";
    indexStatus: "PENDING" | "INDEXING" | "READY" | "FAILED";
    testCount: number;
    candidateSessionCount: number;
    latestValidationRun: {
      id: string;
      status: string;
      passedCount: number;
      totalCount: number;
      durationMs: number | null;
      createdAt: string;
    } | null;
  }>;
  recentRuns: Array<{
    id: string;
    sessionId: string;
    slug: string;
    userEmail: string;
    attemptNumber: number;
    evalType: string;
    status: string;
    passedCount: number;
    totalCount: number;
    durationMs: number | null;
    errorMessage: string | null;
    createdAt: string;
  }>;
  flaggedAiLogs: Array<{
    id: string;
    sessionId: string;
    slug: string;
    userEmail: string;
    intentLabel: string;
    policyAction: "REFUSED" | "HINT_DOWNGRADED" | "ALLOWED";
    contentPreview: string;
    createdAt: string;
  }>;
  users: Array<{
    id: string;
    email: string;
    role: "CANDIDATE" | "ADMIN";
    status: "ACTIVE" | "SUSPENDED";
    isAllowlisted: boolean;
    displayName: string;
    handle: string;
    sessionCount: number;
    createdAt: string;
  }>;
}

const VALIDATION_BADGE: Record<string, string> = {
  PENDING: "border-zinc-700 bg-zinc-900 text-zinc-300",
  VALIDATING: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  VALIDATED: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  FAILED: "border-rose-500/40 bg-rose-500/10 text-rose-300",
};

const STATUS_BADGE: Record<string, string> = {
  DRAFT: "border-zinc-700 bg-zinc-900 text-zinc-300",
  VALIDATING: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  READY: "border-cyan-500/40 bg-cyan-500/10 text-cyan-300",
  PUBLISHED: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  ARCHIVED: "border-zinc-800 bg-zinc-950 text-zinc-500",
};

export default function AdminConsolePage() {
  const { user, isLoading: authLoading, apiFetch } = useAuth();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [activeTab, setActiveTab] = useState<"assessments" | "runs" | "ai" | "users">(
    "assessments"
  );

  const [showImport, setShowImport] = useState(false);
  const [sourceType, setSourceType] = useState<"LOCAL_TEMPLATE" | "GIT">("LOCAL_TEMPLATE");
  const [templateSlug, setTemplateSlug] = useState("moviedb");
  const [gitUrl, setGitUrl] = useState("");
  const [commitSha, setCommitSha] = useState("");
  const [baseImageRef, setBaseImageRef] = useState("");
  const [importing, setImporting] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const data = await apiFetch<AdminOverviewResponse>("/api/admin/overview");
      setOverview(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin overview");
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    if (authLoading) return;
    if (!user || user.role !== "ADMIN") {
      setLoading(false);
      return;
    }
    void loadOverview();
  }, [authLoading, loadOverview, user]);

  const hasValidating = useMemo(
    () =>
      overview?.assessments.some(
        (a) => a.validationStatus === "VALIDATING" || a.status === "VALIDATING"
      ) ?? false,
    [overview]
  );

  // Auto-poll while an ADMIN_VALIDATION job is executing in BullMQ/Docker worker
  useEffect(() => {
    if (!hasValidating) return;
    const timer = setInterval(() => {
      void loadOverview();
    }, 2000);
    return () => clearInterval(timer);
  }, [hasValidating, loadOverview]);

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    setImporting(true);
    setBanner(null);
    try {
      const payload =
        sourceType === "LOCAL_TEMPLATE"
          ? {
              sourceType: "LOCAL_TEMPLATE" as const,
              templateSlug: templateSlug.trim(),
              baseImageRef: baseImageRef.trim() || undefined,
            }
          : {
              sourceType: "GIT" as const,
              gitUrl: gitUrl.trim(),
              commitSha: commitSha.trim(),
              baseImageRef: baseImageRef.trim() || undefined,
            };

      const res = await apiFetch<{
        slug: string;
        testCount: number;
        chunksCount: number;
        edgesCount: number;
      }>("/api/admin/repositories/import", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      setBanner({
        kind: "ok",
        text: `Imported "${res.slug}" (${res.testCount} tests, ${res.chunksCount} AI chunks, ${res.edgesCount} AST edges). Run Validate Harness before publishing.`,
      });
      setShowImport(false);
      await loadOverview();
    } catch (err) {
      setBanner({
        kind: "err",
        text: err instanceof ApiClientError ? err.message : "Repository import failed",
      });
    } finally {
      setImporting(false);
    }
  }

  async function handleValidate(assessmentId: string, slug: string) {
    setBusyActionId(`val:${assessmentId}`);
    setBanner(null);
    try {
      const res = await apiFetch<{ evaluationRunId: string }>(
        `/api/admin/assessments/${assessmentId}/validate`,
        { method: "POST" }
      );
      setBanner({
        kind: "ok",
        text: `Queued clean baseline Docker+MongoDB validation for "${slug}" (run ${res.evaluationRunId.slice(0, 8)}).`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({
        kind: "err",
        text: err instanceof Error ? err.message : "Failed to queue validation",
      });
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleStatusChange(
    assessmentId: string,
    status: "DRAFT" | "READY" | "PUBLISHED" | "ARCHIVED"
  ) {
    setBusyActionId(`status:${assessmentId}`);
    setBanner(null);
    try {
      await apiFetch(`/api/admin/assessments/${assessmentId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setBanner({ kind: "ok", text: `Updated assessment status to ${status}.` });
      await loadOverview();
    } catch (err) {
      setBanner({
        kind: "err",
        text: err instanceof Error ? err.message : "Failed to update assessment status",
      });
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleReindex(assessmentId: string, slug: string) {
    setBusyActionId(`idx:${assessmentId}`);
    setBanner(null);
    try {
      const res = await apiFetch<{ chunksCount: number; edgesCount: number; embedded: boolean }>(
        `/api/admin/assessments/${assessmentId}/reindex`,
        { method: "POST" }
      );
      setBanner({
        kind: "ok",
        text: `Re-indexed "${slug}": ${res.chunksCount} chunks, ${res.edgesCount} AST edges (pgvector embedded=${String(res.embedded)}).`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({
        kind: "err",
        text: err instanceof Error ? err.message : "AI re-index failed",
      });
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleResetDemo() {
    setBusyActionId("reset-demo");
    setBanner(null);
    try {
      const res = await apiFetch<{ clearedSessions: number; seededSlug: string }>(
        "/api/admin/demo/reset",
        {
          method: "POST",
          body: JSON.stringify({ confirm: "RESET_DEMO" }),
        }
      );
      setConfirmReset(false);
      setBanner({
        kind: "ok",
        text: `Demo reset complete: cleared ${res.clearedSessions} candidate session(s) and ensured "${res.seededSlug}" is seeded & published.`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({
        kind: "err",
        text: err instanceof Error ? err.message : "Demo reset failed",
      });
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleUserRoleChange(
    targetUserId: string,
    email: string,
    nextRole: "CANDIDATE" | "ADMIN"
  ) {
    setBusyActionId(`role:${targetUserId}`);
    setBanner(null);
    try {
      await apiFetch(`/api/admin/users/${targetUserId}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role: nextRole }),
      });
      setBanner({
        kind: "ok",
        text: `Updated ${email} role to ${nextRole}.`,
      });
      await loadOverview();
    } catch (err) {
      setBanner({
        kind: "err",
        text: err instanceof Error ? err.message : "Failed to update user role",
      });
    } finally {
      setBusyActionId(null);
    }
  }

  if (authLoading || loading) {
    return (
      <main className="mx-auto flex min-h-[60vh] max-w-6xl items-center justify-center px-4">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
      </main>
    );
  }

  if (!user) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="rounded-2xl border border-[#18221D] bg-[#0D1114] p-8">
          <ShieldAlert className="mx-auto h-8 w-8 text-amber-400" />
          <h1 className="mt-3 text-lg font-semibold text-zinc-100">Sign in required</h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            Sign in with an administrator account to access BuildGrid repository management and
            safety telemetry.
          </p>
          <Link
            href="/login"
            className="mt-5 inline-flex items-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400"
          >
            Go to Sign In
          </Link>
        </div>
      </main>
    );
  }

  if (user.role !== "ADMIN") {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <div className="rounded-2xl border border-rose-500/30 bg-[#0D1114] p-8">
          <ShieldAlert className="mx-auto h-8 w-8 text-rose-400" />
          <h1 className="mt-3 text-lg font-semibold text-zinc-100">403 · Access Denied</h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            Signed in as <span className="font-mono text-zinc-200">{user.email}</span>. This area is
            restricted to authorized BuildGrid administrators.
          </p>
          <Link
            href="/assessments"
            className="mt-5 inline-flex items-center rounded-lg border border-[#18221D] bg-[#07090B] px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:border-emerald-500/40"
          >
            Back to Assessments
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
            <ShieldCheck className="h-4 w-4" />
            Admin Control Plane
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-zinc-100">
            Repositories, Harness Validation & Audit Logs
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#18221D] bg-[#0D1114] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-emerald-500/40 hover:text-zinc-100"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${hasValidating ? "animate-spin text-amber-400" : ""}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Import Repository
          </button>

          {confirmReset ? (
            <div className="flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5">
              <span className="text-xs text-rose-200">Reset demo sessions?</span>
              <button
                type="button"
                disabled={busyActionId === "reset-demo"}
                onClick={() => void handleResetDemo()}
                className="rounded bg-rose-500 px-2 py-0.5 text-xs font-semibold text-zinc-950 hover:bg-rose-400 disabled:opacity-50"
              >
                {busyActionId === "reset-demo" ? "Resetting..." : "Confirm"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded px-2 py-0.5 text-xs text-zinc-300 hover:text-white"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-[#0D1114] px-3 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-500/10"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Demo Reset
            </button>
          )}
        </div>
      </div>

      {banner ? (
        <div
          className={`mb-5 flex items-center gap-2.5 rounded-xl border px-4 py-3 text-xs ${
            banner.kind === "ok"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/30 bg-rose-500/10 text-rose-200"
          }`}
        >
          {banner.kind === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          )}
          <span>{banner.text}</span>
        </div>
      ) : null}

      {error ? (
        <div className="mb-5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
          {error}
        </div>
      ) : null}

      {showImport ? (
        <form
          onSubmit={(e) => void handleImport(e)}
          className="mb-6 rounded-2xl border border-emerald-500/30 bg-[#0D1114] p-5"
        >
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <UploadCloud className="h-4 w-4 text-emerald-400" />
              Import Assessment Repository (via <code className="text-emerald-300">buildgrid.json</code>)
            </h2>
            <div className="flex rounded-lg border border-[#18221D] bg-[#07090B] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSourceType("LOCAL_TEMPLATE")}
                className={`rounded-md px-3 py-1 font-medium transition ${
                  sourceType === "LOCAL_TEMPLATE"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Local Template
              </button>
              <button
                type="button"
                onClick={() => setSourceType("GIT")}
                className={`rounded-md px-3 py-1 font-medium transition ${
                  sourceType === "GIT"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Git URL + Commit SHA
              </button>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            {sourceType === "LOCAL_TEMPLATE" ? (
              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-medium text-zinc-400">
                  Template Folder (<code className="text-emerald-300">templates/&lt;slug&gt;</code>)
                </label>
                <input
                  required
                  value={templateSlug}
                  onChange={(e) => setTemplateSlug(e.target.value)}
                  placeholder="e.g. moviedb"
                  className="w-full rounded-lg border border-[#18221D] bg-[#07090B] px-3 py-2 font-mono text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
                />
              </div>
            ) : (
              <>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-400">
                    HTTPS Git URL
                  </label>
                  <input
                    required
                    type="url"
                    value={gitUrl}
                    onChange={(e) => setGitUrl(e.target.value)}
                    placeholder="https://github.com/org/repo.git"
                    className="w-full rounded-lg border border-[#18221D] bg-[#07090B] px-3 py-2 font-mono text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-400">
                    Pinned Commit SHA
                  </label>
                  <input
                    required
                    value={commitSha}
                    onChange={(e) => setCommitSha(e.target.value)}
                    placeholder="7-40 hex commit hash"
                    className="w-full rounded-lg border border-[#18221D] bg-[#07090B] px-3 py-2 font-mono text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
                  />
                </div>
              </>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-400">
                Docker Base Image (optional)
              </label>
              <input
                value={baseImageRef}
                onChange={(e) => setBaseImageRef(e.target.value)}
                placeholder="buildgrid-sandbox-<slug>:local"
                className="w-full rounded-lg border border-[#18221D] bg-[#07090B] px-3 py-2 font-mono text-xs text-zinc-100 focus:border-emerald-500/60 focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-4 border-t border-[#18221D] pt-3">
            <p className="text-xs text-zinc-400">
              Imports enter <code className="text-zinc-200">DRAFT</code> and trigger AST +{" "}
              <code className="text-emerald-300">pgvector</code> indexing automatically. Run{" "}
              <strong className="text-zinc-200">Validate Harness</strong> before publishing.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowImport(false)}
                className="rounded-lg border border-[#18221D] px-3 py-1.5 text-xs text-zinc-300 hover:bg-[#12181D]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={importing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {importing ? "Importing & Indexing..." : "Import Repository"}
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {overview ? (
        <>
          <section className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: "Total Users", value: overview.stats.totalUsers, accent: "text-zinc-100" },
              { label: "Active Sessions", value: overview.stats.activeSessions, accent: "text-emerald-400" },
              { label: "Total Runs", value: overview.stats.totalRuns, accent: "text-zinc-100" },
              {
                label: "Infra Errors",
                value: overview.stats.infraErrorCount,
                accent: overview.stats.infraErrorCount > 0 ? "text-rose-400" : "text-zinc-400",
              },
              {
                label: "Timeouts",
                value: overview.stats.timedOutCount,
                accent: overview.stats.timedOutCount > 0 ? "text-amber-400" : "text-zinc-400",
              },
              {
                label: "Flagged AI Logs",
                value: overview.stats.flaggedAiCount,
                accent: overview.stats.flaggedAiCount > 0 ? "text-amber-300" : "text-zinc-400",
              },
            ].map((card) => (
              <div
                key={card.label}
                className="rounded-xl border border-[#18221D] bg-[#0D1114] px-4 py-3"
              >
                <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                  {card.label}
                </p>
                <p className={`mt-1 font-mono text-xl font-bold ${card.accent}`}>{card.value}</p>
              </div>
            ))}
          </section>

          <div className="mb-4 flex items-center gap-2 border-b border-[#18221D] pb-2">
            {[
              {
                id: "assessments" as const,
                label: `Repositories & Assessments (${overview.assessments.length})`,
                icon: FolderGit2,
              },
              {
                id: "runs" as const,
                label: `Evaluation Audit (${overview.recentRuns.length})`,
                icon: Activity,
              },
              {
                id: "ai" as const,
                label: `Flagged AI Safety Logs (${overview.flaggedAiLogs.length})`,
                icon: Sparkles,
              },
              {
                id: "users" as const,
                label: `Users & Roles (${overview.users.length})`,
                icon: Users,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "text-zinc-400 hover:bg-[#12181D] hover:text-zinc-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {activeTab === "assessments" ? (
            <div className="overflow-x-auto rounded-2xl border border-[#18221D] bg-[#0D1114]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#18221D] bg-[#07090B] text-[11px] uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-4 py-3">Repository</th>
                    <th className="px-4 py-3">Tests / Attempts</th>
                    <th className="px-4 py-3">Validation</th>
                    <th className="px-4 py-3">AI Index</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18221D]">
                  {overview.assessments.map((a) => {
                    const isBusy = busyActionId?.endsWith(`:${a.id}`);
                    return (
                      <tr key={a.id} className="hover:bg-[#12181D]/40">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-zinc-100">{a.title}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-400">
                            <span className="text-emerald-400">{a.slug}</span>
                            <span>·</span>
                            <span>{a.difficulty}</span>
                            <span>·</span>
                            <span title={a.baseImageRef}>{a.commitSha.slice(0, 8)}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-zinc-300">
                          <div>{a.testCount} tests</div>
                          <div className="text-[11px] text-zinc-500">
                            {a.candidateSessionCount} candidate runs
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex rounded-md border px-2 py-0.5 font-mono text-[11px] ${
                              VALIDATION_BADGE[a.validationStatus] ?? VALIDATION_BADGE.PENDING
                            }`}
                          >
                            {a.validationStatus}
                          </span>
                          {a.latestValidationRun ? (
                            <div className="mt-1 font-mono text-[10px] text-zinc-400">
                              Baseline: {a.latestValidationRun.passedCount}/
                              {a.latestValidationRun.totalCount} ({a.latestValidationRun.status})
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-3">
                          <span className="rounded-md border border-[#18221D] bg-[#07090B] px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                            {a.indexStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex rounded-md border px-2 py-0.5 font-mono text-[11px] ${
                              STATUS_BADGE[a.status] ?? STATUS_BADGE.DRAFT
                            }`}
                          >
                            {a.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={Boolean(isBusy)}
                              onClick={() => void handleValidate(a.id, a.slug)}
                              className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
                            >
                              <Play className="h-3 w-3" />
                              Validate Harness
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(isBusy)}
                              onClick={() => void handleReindex(a.id, a.slug)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#18221D] bg-[#07090B] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:border-emerald-500/40 disabled:opacity-50"
                            >
                              <DatabaseZap className="h-3 w-3 text-emerald-400" />
                              Re-index AI
                            </button>
                            {a.status === "PUBLISHED" ? (
                              <button
                                type="button"
                                disabled={Boolean(isBusy)}
                                onClick={() => void handleStatusChange(a.id, "ARCHIVED")}
                                className="rounded-md border border-zinc-700 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                              >
                                Archive
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={Boolean(isBusy) || a.validationStatus !== "VALIDATED"}
                                title={
                                  a.validationStatus !== "VALIDATED"
                                    ? "Validate Harness before publishing"
                                    : "Publish assessment"
                                }
                                onClick={() => void handleStatusChange(a.id, "PUBLISHED")}
                                className="rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
                              >
                                Publish
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          {activeTab === "runs" ? (
            <div className="overflow-x-auto rounded-2xl border border-[#18221D] bg-[#0D1114]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#18221D] bg-[#07090B] text-[11px] uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-4 py-3">Run</th>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Score</th>
                    <th className="px-4 py-3">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18221D]">
                  {overview.recentRuns.map((r) => (
                    <tr key={r.id} className="hover:bg-[#12181D]/40">
                      <td className="px-4 py-2.5 font-mono text-[11px] text-zinc-300">
                        {r.slug} · <span className="text-zinc-500">{r.id.slice(0, 8)}</span>
                      </td>
                      <td className="px-4 py-2.5 text-zinc-300">{r.userEmail}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-zinc-400">
                        {r.evalType}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                            r.status === "COMPLETED"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : r.status === "FAILED_TESTS"
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-rose-500/15 text-rose-300"
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-zinc-200">
                        {r.passedCount}/{r.totalCount}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-zinc-400">
                        {r.durationMs !== null ? `${r.durationMs} ms` : "—"}
                      </td>
                    </tr>
                  ))}
                  {overview.recentRuns.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                        No evaluation runs recorded yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}

          {activeTab === "ai" ? (
            <div className="overflow-x-auto rounded-2xl border border-[#18221D] bg-[#0D1114]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#18221D] bg-[#07090B] text-[11px] uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-4 py-3">User / Repo</th>
                    <th className="px-4 py-3">Intent</th>
                    <th className="px-4 py-3">Policy Action</th>
                    <th className="px-4 py-3">Response Preview</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18221D]">
                  {overview.flaggedAiLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#12181D]/40">
                      <td className="px-4 py-2.5">
                        <div className="text-zinc-200">{log.userEmail}</div>
                        <div className="font-mono text-[11px] text-emerald-400">{log.slug}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-zinc-300">
                        {log.intentLabel}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                            log.policyAction === "REFUSED"
                              ? "bg-rose-500/15 text-rose-300"
                              : "bg-amber-500/15 text-amber-300"
                          }`}
                        >
                          {log.policyAction}
                        </span>
                      </td>
                      <td className="max-w-md truncate px-4 py-2.5 text-zinc-400">
                        {log.contentPreview}
                      </td>
                    </tr>
                  ))}
                  {overview.flaggedAiLogs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-zinc-500">
                        No flagged prompt-injection or solution-downgrade AI events yet.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}

          {activeTab === "users" ? (
            <div className="overflow-x-auto rounded-2xl border border-[#18221D] bg-[#0D1114]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#18221D] bg-[#07090B] text-[11px] uppercase tracking-wider text-zinc-500">
                  <tr>
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Attempts</th>
                    <th className="px-4 py-3 text-right">Access Control</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#18221D]">
                  {overview.users.map((u) => {
                    const isSelf = u.id === user.id;
                    const isBusy = busyActionId === `role:${u.id}`;
                    return (
                      <tr key={u.id} className="hover:bg-[#12181D]/40">
                        <td className="px-4 py-3">
                          <div className="font-medium text-zinc-100">
                            {u.displayName}{" "}
                            <span className="font-mono text-[11px] text-zinc-400">@{u.handle}</span>
                          </div>
                          <div className="font-mono text-[11px] text-zinc-400">{u.email}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                                u.role === "ADMIN"
                                  ? "bg-emerald-500/15 text-emerald-300"
                                  : "bg-zinc-800 text-zinc-300"
                              }`}
                            >
                              {u.role}
                            </span>
                            {u.isAllowlisted ? (
                              <span
                                title="Protected by server ADMIN_EMAILS"
                                className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300"
                              >
                                env-allowlist
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-zinc-300">{u.sessionCount}</td>
                        <td className="px-4 py-3 text-right">
                          {u.role === "ADMIN" ? (
                            <button
                              type="button"
                              disabled={isBusy || isSelf || u.isAllowlisted}
                              title={
                                isSelf
                                  ? "Cannot revoke your own admin role"
                                  : u.isAllowlisted
                                    ? "Managed via ADMIN_EMAILS"
                                    : "Demote to Candidate"
                              }
                              onClick={() => void handleUserRoleChange(u.id, u.email, "CANDIDATE")}
                              className="rounded-md border border-zinc-700 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {isSelf ? "Current Admin" : "Revoke Admin"}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleUserRoleChange(u.id, u.email, "ADMIN")}
                              className="rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
                            >
                              Grant Admin
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
