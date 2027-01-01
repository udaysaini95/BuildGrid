"use client";

import { EmailPreferencesCard } from "@/components/EmailPreferencesCard";
import { getDifficultyBadge } from "@/lib/difficulty";

import { AlertCircle, CheckCircle2, Github, Loader2, Save, Trophy, User } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/context/AuthContext";

interface AttemptSummary {
  sessionId: string;
  assessmentId: string;
  slug: string;
  title: string;
  difficulty: string;
  attemptNumber: number;
  status: string;
  startedAt: string;
  submittedAt: string | null;
  submissionReason: string | null;
  finalPassedCount: number | null;
  finalTotalCount: number | null;
}

interface ProfileResponse {
  user: {
    id: string;
    email: string;
    role: string;
    profile: {
      displayName: string;
      handle: string;
      bio: string | null;
      githubUrl: string | null;
      avatarUrl: string | null;
    } | null;
  };
  attempts: AttemptSummary[];
}

export default function ProfilePage() {
  const router = useRouter();
  const { user, isLoading: authLoading, apiFetch, refreshSession } = useAuth();

  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [bio, setBio] = useState("");
  const [githubUrl, setGithubUrl] = useState("");
  const [attempts, setAttempts] = useState<AttemptSummary[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }

    let active = true;
    void (async () => {
      try {
        const data = await apiFetch<ProfileResponse>("/api/profile");
        if (!active) return;
        setDisplayName(data.user.profile?.displayName ?? "");
        setHandle(data.user.profile?.handle ?? "");
        setBio(data.user.profile?.bio ?? "");
        setGithubUrl(data.user.profile?.githubUrl ?? "");
        setAttempts(data.attempts);
      } catch (err) {
        if (active) {
          setStatusMsg({
            type: "err",
            text: err instanceof Error ? err.message : "Failed to load profile",
          });
        }
      } finally {
        if (active) setLoadingData(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [authLoading, user, apiFetch, router]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);

    try {
      await apiFetch("/api/profile", {
        method: "PATCH",
        body: JSON.stringify({
          displayName,
          handle,
          bio: bio.trim() ? bio.trim() : null,
          githubUrl: githubUrl.trim() ? githubUrl.trim() : null,
        }),
      });
      await refreshSession();
      setStatusMsg({ type: "ok", text: "Profile updated successfully." });
    } catch (err) {
      setStatusMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Could not update profile",
      });
    } finally {
      setSaving(false);
    }
  }

  if (authLoading || loadingData) {
    return (
      <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
      </div>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Developer Profile</h1>
          <p className="mt-1 text-sm text-zinc-400">{user?.email}</p>
        </div>
        <Link
          href="/assessments"
          className="rounded-md border border-zinc-800 bg-[#0c0e12] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:text-zinc-50"
        >
          Browse Assessments
        </Link>
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <section className="rounded-xl border border-zinc-800/85 bg-[#0c0e12] p-6 lg:col-span-2">
          <div className="mb-5 flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <User className="h-4 w-4 text-zinc-400" />
            Profile Settings
          </div>

          {statusMsg && (
            <div
              className={`mb-4 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                statusMsg.type === "ok"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-300"
              }`}
            >
              {statusMsg.type === "ok" ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300" htmlFor="displayName">
                Display Name
              </label>
              <input
                id="displayName"
                type="text"
                required
                minLength={2}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-[#09090b] px-3 py-2 text-sm text-zinc-100 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300" htmlFor="handle">
                Username
              </label>
              <input
                id="handle"
                type="text"
                required
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                placeholder="uday-saini"
                className="w-full rounded-lg border border-zinc-800 bg-[#09090b] px-3 py-2 font-mono text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300" htmlFor="github">
                GitHub URL
              </label>
              <div className="relative">
                <Github className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
                <input
                  id="github"
                  type="url"
                  value={githubUrl}
                  onChange={(e) => setGithubUrl(e.target.value)}
                  placeholder="https://github.com/username"
                  className="w-full rounded-lg border border-zinc-800 bg-[#09090b] py-2 pl-9 pr-3 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-300" htmlFor="bio">
                Bio
              </label>
              <textarea
                id="bio"
                rows={3}
                maxLength={400}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Backend engineer preparing for SDE interviews..."
                className="w-full rounded-lg border border-zinc-800 bg-[#09090b] px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Profile
            </button>
          </form>
          <EmailPreferencesCard />
        </section>

        <section className="rounded-xl border border-zinc-800/85 bg-[#0c0e12] p-6 lg:col-span-3">
          <div className="mb-5 flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Trophy className="h-4 w-4 text-zinc-400" />
            Assessment Attempt History
          </div>

          {attempts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-zinc-800 bg-[#09090b] p-8 text-center">
              <p className="text-sm text-zinc-300">No assessment attempts yet.</p>
              <p className="mt-1 text-xs text-zinc-500">
                Your submitted scores and timed auto-submissions will appear here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {attempts.map((a) => {
                const diff = getDifficultyBadge(a.difficulty);
                return (
                  <div
                    key={a.sessionId}
                    className="flex items-center justify-between gap-4 rounded-xl border border-zinc-800/80 bg-[#09090b] px-4 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium leading-snug text-zinc-100">
                        {a.title}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-zinc-500">
                        <span className={`rounded px-1.5 py-0.5 font-sans font-medium ${diff.className}`}>
                          {diff.label}
                        </span>
                        <span>·</span>
                        <span className="shrink-0 whitespace-nowrap rounded bg-zinc-900 px-2 py-0.5 text-zinc-300">
                          Attempt #{a.attemptNumber}
                        </span>
                        <span>·</span>
                        <span className="whitespace-nowrap">
                          {new Date(a.startedAt).toLocaleString(undefined, {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </span>
                        <span>·</span>
                        <span
                          className={
                            a.status === "COMPLETED"
                              ? "text-emerald-400"
                              : a.status === "ACTIVE"
                                ? "text-amber-300"
                                : "text-rose-400"
                          }
                        >
                          {a.status}
                        </span>
                      </div>
                    </div>
                    <div className="shrink-0 whitespace-nowrap text-right font-mono text-sm font-semibold tabular-nums text-emerald-400">
                      {a.finalPassedCount !== null && a.finalTotalCount !== null
                        ? `${a.finalPassedCount} / ${a.finalTotalCount}`
                        : "—"}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
