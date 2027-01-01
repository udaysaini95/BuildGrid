"use client";

import { Loader2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { ApiClientError } from "@/lib/api";
import { getDifficultyBadge } from "@/lib/difficulty";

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

export default function AdminConsolePage() {
  const { user, isLoading: authLoading, apiFetch } = useAuth();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [tab, setTab] = useState<"assessments" | "runs" | "ai" | "users">("assessments");

  // Direct GitHub Repo Import (primary minimal flow)
  const [gitUrl, setGitUrl] = useState("");
  const [branchOrRef, setBranchOrRef] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [titleOverride, setTitleOverride] = useState("");
  const [difficultyOverride, setDifficultyOverride] = useState<"" | "EASY" | "MEDIUM" | "HARD">("");
  const [baseImageRef, setBaseImageRef] = useState("buildgrid-sandbox-moviedb:local");
  const [localSlug, setLocalSlug] = useState("");

  const [importing, setImporting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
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

  useEffect(() => {
    if (!hasValidating) return;
    const timer = setInterval(() => void loadOverview(), 2000);
    return () => clearInterval(timer);
  }, [hasValidating, loadOverview]);

  async function handleGithubImport(e: React.FormEvent) {
    e.preventDefault();
    setImporting(true);
    setNotice(null);

    try {
      const trimmedLocal = localSlug.trim();
      const refVal = branchOrRef.trim();
      const looksLikeSha = /^[0-9a-fA-F]{7,40}$/.test(refVal);

      const payload = trimmedLocal
        ? {
            sourceType: "LOCAL_TEMPLATE" as const,
            templateSlug: trimmedLocal,
            baseImageRef: baseImageRef.trim() || undefined,
          }
        : {
            sourceType: "GIT" as const,
            gitUrl: gitUrl.trim(),
            branch: refVal && !looksLikeSha ? refVal : undefined,
            commitSha: refVal && looksLikeSha ? refVal : undefined,
            titleOverride: titleOverride.trim() || undefined,
            difficultyOverride: difficultyOverride || undefined,
            baseImageRef: baseImageRef.trim() || undefined,
          };

      const res = await apiFetch<{
        slug: string;
        commitSha: string;
        testCount: number;
        chunksCount: number;
        synthesizedManifest?: boolean;
      }>("/api/admin/repositories/import", {
        method: "POST",
        body: JSON.stringify(payload),
      });

      setNotice({
        kind: "ok",
        text: `Imported ${res.slug} (${res.commitSha.slice(0, 7)}) · ${res.testCount} tests, ${res.chunksCount} indexed chunks${
          res.synthesizedManifest ? " (auto-detected from package.json)" : ""
        }. Run Validate before publishing.`,
      });
      setGitUrl("");
      setBranchOrRef("");
      setTitleOverride("");
      setLocalSlug("");
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: "err",
        text: err instanceof ApiClientError ? err.message : "Repository import failed",
      });
    } finally {
      setImporting(false);
    }
  }

  async function handleValidate(assessmentId: string, slug: string) {
    setBusyId(`val:${assessmentId}`);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/assessments/${assessmentId}/validate`, { method: "POST" });
      setNotice({ kind: "ok", text: `Validation queued for ${slug}.` });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Validation failed to start",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleStatusChange(
    assessmentId: string,
    status: "DRAFT" | "READY" | "PUBLISHED" | "ARCHIVED"
  ) {
    setBusyId(`st:${assessmentId}`);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/assessments/${assessmentId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Status update failed",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleReindex(assessmentId: string, slug: string) {
    setBusyId(`idx:${assessmentId}`);
    setNotice(null);
    try {
      const res = await apiFetch<{ chunksCount: number; edgesCount: number }>(
        `/api/admin/assessments/${assessmentId}/reindex`,
        { method: "POST" }
      );
      setNotice({
        kind: "ok",
        text: `Re-indexed ${slug}: ${res.chunksCount} chunks, ${res.edgesCount} edges.`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Re-index failed",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleResetDemo() {
    setBusyId("reset");
    setNotice(null);
    try {
      const res = await apiFetch<{ clearedSessions: number }>("/api/admin/demo/reset", {
        method: "POST",
        body: JSON.stringify({ confirm: "RESET_DEMO" }),
      });
      setConfirmReset(false);
      setNotice({
        kind: "ok",
        text: `Cleared ${res.clearedSessions} candidate session(s).`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Demo reset failed",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRoleChange(userId: string, email: string, nextRole: "CANDIDATE" | "ADMIN") {
    setBusyId(`role:${userId}`);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/users/${userId}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role: nextRole }),
      });
      setNotice({ kind: "ok", text: `${email} -> ${nextRole}` });
      await loadOverview();
    } catch (err) {
      setNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Role update failed",
      });
    } finally {
      setBusyId(null);
    }
  }

  if (authLoading || loading) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
      </main>
    );
  }

  if (!user) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <p className="text-sm font-medium text-zinc-200">Sign in required</p>
        <Link
          href="/login"
          className="mt-4 inline-block rounded-md bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-zinc-950"
        >
          Sign in
        </Link>
      </main>
    );
  }

  if (user.role !== "ADMIN") {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <p className="text-sm font-medium text-zinc-200">403 · Access Denied</p>
        <p className="mt-1.5 text-xs text-zinc-400">
          {user.email} is not authorized to access administrator controls.
        </p>
        <Link
          href="/assessments"
          className="mt-4 inline-block rounded-md border border-[#202328] px-3.5 py-1.5 text-xs text-zinc-300 hover:border-zinc-700"
        >
          Back to Assessments
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[#202328] pb-4">
        <div>
          <h1 className="text-lg font-semibold text-zinc-100">Admin</h1>
          {overview ? (
            <p className="mt-0.5 font-mono text-xs text-zinc-500">
              {overview.stats.totalUsers} users · {overview.stats.activeSessions} active ·{" "}
              {overview.stats.totalRuns} runs · {overview.stats.infraErrorCount} infra errors ·{" "}
              {overview.stats.flaggedAiCount} flagged AI
            </p>
          ) : null}
        </div>

        <div className="flex items-center gap-2 text-xs">
          {confirmReset ? (
            <>
              <button
                type="button"
                disabled={busyId === "reset"}
                onClick={() => void handleResetDemo()}
                className="rounded-md bg-rose-500 px-2.5 py-1 font-medium text-zinc-950 hover:bg-rose-400"
              >
                {busyId === "reset" ? "Resetting..." : "Confirm Reset"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="rounded-md border border-[#202328] px-2.5 py-1 text-zinc-400 hover:text-zinc-200"
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="rounded-md border border-[#202328] px-3 py-1.5 text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200"
            >
              Reset Demo
            </button>
          )}
        </div>
      </div>

      {/* Minimal GitHub URL Import Form */}
      <form
        onSubmit={(e) => void handleGithubImport(e)}
        className="mb-6 rounded-lg border border-[#202328] bg-[#101114] p-4"
      >
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <input
            type="url"
            required={!localSlug.trim()}
            disabled={Boolean(localSlug.trim())}
            value={gitUrl}
            onChange={(e) => setGitUrl(e.target.value)}
            placeholder="https://github.com/owner/repository"
            className="flex-1 rounded-md border border-[#202328] bg-[#09090b] px-3 py-1.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none disabled:opacity-40"
          />
          <input
            value={branchOrRef}
            disabled={Boolean(localSlug.trim())}
            onChange={(e) => setBranchOrRef(e.target.value)}
            placeholder="Branch or commit SHA (optional)"
            className="w-full rounded-md border border-[#202328] bg-[#09090b] px-3 py-1.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none sm:w-56 disabled:opacity-40"
          />
          <button
            type="submit"
            disabled={importing}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
          >
            {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            {importing ? "Importing..." : "Import as Assessment"}
          </button>
        </div>

        <div className="mt-2.5 flex items-center justify-between text-[11px] text-zinc-500">
          <span>
            Supports repos with <code className="text-zinc-300">buildgrid.json</code> or standard{" "}
            <code className="text-zinc-300">package.json</code> + tests.
          </span>
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="font-mono text-zinc-400 hover:text-zinc-200"
          >
            {showAdvanced ? "Hide options" : "Options"}
          </button>
        </div>

        {showAdvanced ? (
          <div className="mt-3 grid gap-2.5 border-t border-[#202328] pt-3 sm:grid-cols-4">
            <input
              value={titleOverride}
              onChange={(e) => setTitleOverride(e.target.value)}
              placeholder="Title override (optional)"
              className="rounded-md border border-[#202328] bg-[#09090b] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
            />
            <select
              value={difficultyOverride}
              onChange={(e) =>
                setDifficultyOverride(e.target.value as "" | "EASY" | "MEDIUM" | "HARD")
              }
              className="rounded-md border border-[#202328] bg-[#09090b] px-2.5 py-1.5 text-xs text-zinc-200 focus:border-emerald-500 focus:outline-none"
            >
              <option value="">Difficulty (auto / MEDIUM)</option>
              <option value="EASY">EASY</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="HARD">HARD</option>
            </select>
            <input
              value={baseImageRef}
              onChange={(e) => setBaseImageRef(e.target.value)}
              placeholder="Sandbox image"
              className="rounded-md border border-[#202328] bg-[#09090b] px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
            />
            <input
              value={localSlug}
              onChange={(e) => setLocalSlug(e.target.value)}
              placeholder="Or local template (e.g. moviedb)"
              className="rounded-md border border-[#202328] bg-[#09090b] px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        ) : null}
      </form>

      {notice ? (
        <div
          className={`mb-4 rounded-md border px-3 py-2 text-xs ${
            notice.kind === "ok"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-rose-500/30 bg-rose-500/10 text-rose-300"
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {error ? (
        <div className="mb-4 rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
          {error}
        </div>
      ) : null}

      {overview ? (
        <>
          <div className="mb-4 flex gap-5 border-b border-[#202328] text-xs">
            {[
              { id: "assessments" as const, label: `Assessments (${overview.assessments.length})` },
              { id: "runs" as const, label: `Runs (${overview.recentRuns.length})` },
              { id: "ai" as const, label: `AI Safety (${overview.flaggedAiLogs.length})` },
              { id: "users" as const, label: `Users (${overview.users.length})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`border-b-2 pb-2 font-medium transition ${
                  tab === item.id
                    ? "border-emerald-500 text-zinc-100"
                    : "border-transparent text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab === "assessments" ? (
            <div className="overflow-x-auto rounded-lg border border-[#202328] bg-[#101114]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#202328] text-[11px] text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Assessment</th>
                    <th className="px-4 py-2.5 font-medium">Source</th>
                    <th className="px-4 py-2.5 font-medium">Validation</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202328]">
                  {overview.assessments.map((a) => {
                    const busy = Boolean(busyId?.endsWith(`:${a.id}`));
                    const diff = getDifficultyBadge(a.difficulty);
                    return (
                      <tr key={a.id} className="hover:bg-[#16181d]/50">
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-zinc-100">{a.title}</span>
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${diff.className}`}>
                              {diff.label}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                            {a.slug} · {a.testCount} tests · {a.candidateSessionCount} attempts
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-zinc-400">
                          {a.gitUrl ? (
                            <a
                              href={a.gitUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-zinc-300 underline decoration-zinc-700 hover:text-emerald-400"
                            >
                              {a.gitUrl.replace(/^https?:\/\/(www\.)?/, "")}
                            </a>
                          ) : (
                            a.templateDir
                          )}
                          <div className="text-[10px] text-zinc-500">{a.commitSha.slice(0, 7)}</div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px]">
                          <span
                            className={
                              a.validationStatus === "VALIDATED"
                                ? "text-emerald-400"
                                : a.validationStatus === "FAILED"
                                  ? "text-rose-400"
                                  : "text-amber-400"
                            }
                          >
                            {a.validationStatus}
                          </span>
                          {a.latestValidationRun ? (
                            <div className="text-[10px] text-zinc-500">
                              {a.latestValidationRun.passedCount}/{a.latestValidationRun.totalCount}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-zinc-300">
                          {a.status}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="flex justify-end gap-2 font-mono text-[11px]">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleValidate(a.id, a.slug)}
                              className="text-zinc-300 hover:text-amber-300 disabled:opacity-40"
                            >
                              Validate
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleReindex(a.id, a.slug)}
                              className="text-zinc-400 hover:text-zinc-200 disabled:opacity-40"
                            >
                              Re-index
                            </button>
                            {a.status === "PUBLISHED" ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleStatusChange(a.id, "ARCHIVED")}
                                className="text-zinc-400 hover:text-rose-300 disabled:opacity-40"
                              >
                                Archive
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={busy || a.validationStatus !== "VALIDATED"}
                                onClick={() => void handleStatusChange(a.id, "PUBLISHED")}
                                className="font-medium text-emerald-400 hover:text-emerald-300 disabled:cursor-not-allowed disabled:text-zinc-600"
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

          {tab === "runs" ? (
            <div className="overflow-x-auto rounded-lg border border-[#202328] bg-[#101114]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#202328] text-[11px] text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Slug / Run</th>
                    <th className="px-4 py-2.5 font-medium">User</th>
                    <th className="px-4 py-2.5 font-medium">Type</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Score</th>
                    <th className="px-4 py-2.5 font-medium">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202328]">
                  {overview.recentRuns.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2 font-mono text-[11px] text-zinc-300">
                        {r.slug} · <span className="text-zinc-500">{r.id.slice(0, 8)}</span>
                      </td>
                      <td className="px-4 py-2 text-zinc-400">{r.userEmail}</td>
                      <td className="px-4 py-2 font-mono text-[11px] text-zinc-500">{r.evalType}</td>
                      <td className="px-4 py-2 font-mono text-[11px] text-zinc-200">{r.status}</td>
                      <td className="px-4 py-2 font-mono text-zinc-300">
                        {r.passedCount}/{r.totalCount}
                      </td>
                      <td className="px-4 py-2 font-mono text-zinc-500">
                        {r.durationMs !== null ? `${r.durationMs}ms` : "—"}
                      </td>
                    </tr>
                  ))}
                  {overview.recentRuns.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                        No runs recorded.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}

          {tab === "ai" ? (
            <div className="overflow-x-auto rounded-lg border border-[#202328] bg-[#101114]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#202328] text-[11px] text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">User / Repo</th>
                    <th className="px-4 py-2.5 font-medium">Intent</th>
                    <th className="px-4 py-2.5 font-medium">Action</th>
                    <th className="px-4 py-2.5 font-medium">Preview</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202328]">
                  {overview.flaggedAiLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="px-4 py-2">
                        <span className="text-zinc-300">{log.userEmail}</span>{" "}
                        <span className="font-mono text-[11px] text-zinc-500">({log.slug})</span>
                      </td>
                      <td className="px-4 py-2 font-mono text-[11px] text-zinc-400">
                        {log.intentLabel}
                      </td>
                      <td className="px-4 py-2 font-mono text-[11px] text-amber-400">
                        {log.policyAction}
                      </td>
                      <td className="max-w-md truncate px-4 py-2 text-zinc-500">
                        {log.contentPreview}
                      </td>
                    </tr>
                  ))}
                  {overview.flaggedAiLogs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-8 text-center text-zinc-500">
                        No flagged AI events.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          ) : null}

          {tab === "users" ? (
            <div className="overflow-x-auto rounded-lg border border-[#202328] bg-[#101114]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#202328] text-[11px] text-zinc-500">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">User</th>
                    <th className="px-4 py-2.5 font-medium">Role</th>
                    <th className="px-4 py-2.5 font-medium">Attempts</th>
                    <th className="px-4 py-2.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#202328]">
                  {overview.users.map((u) => {
                    const isSelf = u.id === user.id;
                    const busy = busyId === `role:${u.id}`;
                    return (
                      <tr key={u.id}>
                        <td className="px-4 py-2.5">
                          <span className="text-zinc-200">{u.email}</span>{" "}
                          <span className="font-mono text-[11px] text-zinc-500">@{u.handle}</span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px]">
                          <span className={u.role === "ADMIN" ? "text-emerald-400" : "text-zinc-400"}>
                            {u.role}
                          </span>
                          {u.isAllowlisted ? (
                            <span className="ml-2 text-[10px] text-zinc-500">[env]</span>
                          ) : null}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-zinc-400">{u.sessionCount}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-[11px]">
                          {u.role === "ADMIN" ? (
                            <button
                              type="button"
                              disabled={busy || isSelf || u.isAllowlisted}
                              onClick={() => void handleRoleChange(u.id, u.email, "CANDIDATE")}
                              className="text-zinc-400 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              {isSelf ? "self" : "Revoke"}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRoleChange(u.id, u.email, "ADMIN")}
                              className="text-emerald-400 hover:text-emerald-300 disabled:opacity-40"
                            >
                              Make Admin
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
