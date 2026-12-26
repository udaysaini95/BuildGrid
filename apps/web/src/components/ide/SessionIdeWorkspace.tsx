"use client";

import { type PreviewStatusPayload, isPathCreatable, isPathLocked } from "@buildgrid/shared";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  FileCode2,
  FilePlus2,
  Folder,
  Globe,
  Loader2,
  Lock,
  Moon,
  Paperclip,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Terminal,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { streamEvaluationRun } from "@/lib/sseClient";

const CodeEditor = dynamic(
  () => import("@/components/ide/CodeEditor").then((m) => m.CodeEditor),
  { ssr: false }
);
const TerminalPanel = dynamic(
  () => import("@/components/ide/TerminalPanel").then((m) => m.TerminalPanel),
  { ssr: false }
);

interface SessionFile {
  path: string;
  content: string;
  locked: boolean;
  isModified: boolean;
  isCustom: boolean;
}

interface LiveTestResult {
  title: string;
  status: "PASSED" | "FAILED" | "SKIPPED";
  durationMs: number | null;
  failureSummary: string | null;
}

interface AiChatMessage {
  id: string;
  sender: "USER" | "ASSISTANT";
  content: string;
  attachedFiles: string[];
  policyAction: "ALLOWED" | "HINT_DOWNGRADED" | "REFUSED" | null;
  citations: Array<{ filePath: string; startLine: number; endLine?: number }>;
}

interface SessionPayload {
  session: {
    id: string;
    status: string;
    attemptNumber: number;
    maxAttempts: number;
    secondsRemaining: number;
    cooldownRemainingSec: number;
    runCooldownSec: number;
    aiMessagesUsed: number;
    aiQuota: number;
  };
  assessment: {
    id: string;
    slug: string;
    title: string;
    lockedPaths: string[];
    creatableRoots: string[];
    hasPreviewSupport?: boolean;
    testCases: Array<{ id: string; externalId: string; title: string; briefSummary: string }>;
  };
  revision: number;
  files: SessionFile[];
  latestRun: {
    id: string;
    status: string;
    passedCount: number;
    totalCount: number;
    testResults: LiveTestResult[];
  } | null;
}

export function SessionIdeWorkspace({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const { user, accessToken, isLoading: authLoading, apiFetch, refreshSession } = useAuth();

  const [data, setData] = useState<SessionPayload | null>(null);
  const [files, setFiles] = useState<SessionFile[]>([]);
  const [revision, setRevision] = useState(1);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activePath, setActivePath] = useState("");
  const [dirtyMap, setDirtyMap] = useState<Record<string, string>>({});
  const [saveState, setSaveState] = useState<"saved" | "saving" | "conflict" | "error">("saved");
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [isRunningTests, setIsRunningTests] = useState(false);
  const [runPhase, setRunPhase] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, LiveTestResult>>({});
  const [expandedTest, setExpandedTest] = useState<string | null>(null);
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [newFileInput, setNewFileInput] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [jumpToLine, setJumpToLine] = useState<{ line: number; seq: number } | null>(null);

  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [aiUsed, setAiUsed] = useState(0);
  const [aiInput, setAiInput] = useState("");
  const [aiAttachedFiles, setAiAttachedFiles] = useState<string[]>([]);
  const [aiSending, setAiSending] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [centerMode, setCenterMode] = useState<"code" | "preview">("code");
  const [previewState, setPreviewState] = useState<PreviewStatusPayload | null>(null);
  const [previewIdleLeft, setPreviewIdleLeft] = useState(0);
  const [previewBusy, setPreviewBusy] = useState<"wake" | "sleep" | "reset" | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewSyncBadge, setPreviewSyncBadge] = useState<string | null>(null);
  const [iframeSeq, setIframeSeq] = useState(0);

  const terminalApiRef = useRef<{ writeLine: (text: string) => void } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef<Record<string, string>>({});
  const revisionRef = useRef<number>(1);
  const tokenRef = useRef<string | null>(null);
  const abortStreamRef = useRef<AbortController | null>(null);

  dirtyRef.current = dirtyMap;
  revisionRef.current = revision;
  tokenRef.current = accessToken;

  const applyLatestTestResults = useCallback((items: LiveTestResult[]) => {
    const map: Record<string, LiveTestResult> = {};
    for (const item of items) {
      map[item.title] = item;
    }
    setTestResults(map);
  }, []);

  const fetchSession = useCallback(async () => {
    try {
      const payload = await apiFetch<SessionPayload>(`/api/sessions/${sessionId}`);
      if (payload.session.status !== "ACTIVE") {
        router.replace(`/sessions/${sessionId}/result`);
        return;
      }

      setData(payload);
      setFiles(payload.files);
      setRevision(payload.revision);
      revisionRef.current = payload.revision;
      setSecondsLeft(payload.session.secondsRemaining);
      setCooldownLeft(payload.session.cooldownRemainingSec);
      setAiUsed(payload.session.aiMessagesUsed);
      setSaveState("saved");
      setDirtyMap({});

      try {
        const aiHistory = await apiFetch<{
          aiMessagesUsed: number;
          messages: AiChatMessage[];
        }>(`/api/sessions/${sessionId}/ai/messages`);
        setAiUsed(aiHistory.aiMessagesUsed);
        setAiMessages(aiHistory.messages);
      } catch {
        // Ignore transient AI history fetch failure
      }

      if (payload.assessment.hasPreviewSupport) {
        try {
          const prevStatus = await apiFetch<PreviewStatusPayload>(
            `/api/sessions/${sessionId}/preview/status`
          );
          setPreviewState(prevStatus);
          setPreviewIdleLeft(prevStatus.idleSecondsRemaining);
        } catch {
          // Ignore transient preview status failure
        }
      }

      if (payload.latestRun?.testResults) {
        applyLatestTestResults(payload.latestRun.testResults);
      }

      const firstUnlocked =
        payload.files.find((f) => !f.locked && f.path.endsWith(".js")) ?? payload.files[0];
      if (firstUnlocked) {
        setOpenTabs((prev) => (prev.length > 0 ? prev : [firstUnlocked.path]));
        setActivePath((prev) => prev || firstUnlocked.path);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load session workspace");
    }
  }, [apiFetch, applyLatestTestResults, router, sessionId]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    void fetchSession();
  }, [authLoading, user, fetchSession, router]);

  useEffect(() => {
    if (!data) return;
    const id = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
      setCooldownLeft((c) => (c > 0 ? c - 1 : 0));
      setPreviewIdleLeft((p) => (p > 0 ? p - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [data]);

  // Reflect server-side idle sleep when preview idle countdown hits 0
  useEffect(() => {
    if (!data?.assessment.hasPreviewSupport) return;
    if (previewState?.status !== "RUNNING" || previewIdleLeft > 0) return;

    const timer = setTimeout(() => {
      void apiFetch<PreviewStatusPayload>(`/api/sessions/${sessionId}/preview/status`)
        .then((res) => {
          setPreviewState(res);
          setPreviewIdleLeft(res.idleSecondsRemaining);
        })
        .catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [apiFetch, data?.assessment.hasPreviewSupport, previewIdleLeft, previewState?.status, sessionId]);

  // Redirect cleanly to result view if countdown expires
  useEffect(() => {
    if (!data || secondsLeft > 0) return;
    const timer = setTimeout(() => {
      router.replace(`/sessions/${sessionId}/result`);
    }, 2000);
    return () => clearTimeout(timer);
  }, [data, secondsLeft, router, sessionId]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      abortStreamRef.current?.abort();
    };
  }, []);

  const flushChanges = useCallback(
    async (explicitUpserts?: Record<string, string>, deletes?: string[]) => {
      const upserts = explicitUpserts ?? dirtyRef.current;
      const deleteList = deletes ?? [];
      if (Object.keys(upserts).length === 0 && deleteList.length === 0) return;

      setSaveState("saving");
      try {
        const res = await apiFetch<{ revision: number; syncedToPreview?: boolean }>(
          `/api/sessions/${sessionId}/workspace`,
          {
            method: "PATCH",
            body: JSON.stringify({
              expectedRevision: revisionRef.current,
              upserts,
              deletes: deleteList,
            }),
          }
        );
        setRevision(res.revision);
        revisionRef.current = res.revision;
        setDirtyMap((prev) => {
          const next = { ...prev };
          for (const k of Object.keys(upserts)) delete next[k];
          return next;
        });
        setSaveState("saved");
        if (res.syncedToPreview) {
          setPreviewSyncBadge(`Live-synced rev ${res.revision}`);
          setPreviewIdleLeft((prev) => (prev > 0 ? Math.max(prev, 600) : 600));
          setIframeSeq((s) => s + 1);
        }
      } catch (err) {
        if (err instanceof Error && err.message.toLowerCase().includes("reload")) {
          setSaveState("conflict");
        } else {
          setSaveState("error");
        }
      }
    },
    [apiFetch, sessionId]
  );

  const scheduleAutosave = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void flushChanges();
    }, 1500);
  }, [flushChanges]);

  const attachRunStream = useCallback(
    async (runId: string) => {
      abortStreamRef.current?.abort();
      const ctrl = new AbortController();
      abortStreamRef.current = ctrl;

      setIsRunningTests(true);
      setRunPhase("QUEUED");

      try {
        await streamEvaluationRun(
          runId,
          () => tokenRef.current,
          refreshSession,
          (ev) => {
            if (ev.type === "status") {
              setRunPhase(ev.status);
            } else if (ev.type === "log") {
              const trimmed = ev.chunk.replace(/\r?\n$/, "");
              if (trimmed) terminalApiRef.current?.writeLine(trimmed);
            } else if (ev.type === "done") {
              setRunPhase(null);
              setIsRunningTests(false);
              applyLatestTestResults(ev.testResults);
              const color = ev.passedCount === ev.totalCount ? "\x1b[32m" : "\x1b[33m";
              terminalApiRef.current?.writeLine(
                `${color}Evaluation finished (${ev.status}): ${ev.passedCount}/${ev.totalCount} passed\x1b[0m`
              );
            }
          },
          ctrl.signal
        );
      } catch (err) {
        if (!ctrl.signal.aborted) {
          setIsRunningTests(false);
          setRunPhase(null);
          terminalApiRef.current?.writeLine(
            `\x1b[31mStream disconnected:\x1b[0m ${err instanceof Error ? err.message : "unknown error"}`
          );
        }
      }
    },
    [applyLatestTestResults, refreshSession]
  );

  const handleRunTests = useCallback(async () => {
    if (isRunningTests || cooldownLeft > 0 || !data) return;
    try {
      await flushChanges();
      terminalApiRef.current?.writeLine("\x1b[33m$ npm test\x1b[0m");
      const res = await apiFetch<{
        evaluationRunId: string;
        cooldownSec: number;
      }>(`/api/sessions/${sessionId}/runs`, { method: "POST" });
      setCooldownLeft(res.cooldownSec);
      await attachRunStream(res.evaluationRunId);
    } catch (err) {
      setIsRunningTests(false);
      terminalApiRef.current?.writeLine(
        `\x1b[31mRun failed:\x1b[0m ${err instanceof Error ? err.message : "Could not start run"}`
      );
    }
  }, [apiFetch, attachRunStream, cooldownLeft, data, flushChanges, isRunningTests, sessionId]);

  const handleSubmitFinal = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    try {
      await flushChanges();
      await apiFetch(`/api/sessions/${sessionId}/submit`, { method: "POST" });
      router.push(`/sessions/${sessionId}/result`);
    } catch (err) {
      setIsSubmitting(false);
      setShowSubmitModal(false);
      terminalApiRef.current?.writeLine(
        `\x1b[31mSubmit failed:\x1b[0m ${err instanceof Error ? err.message : "Retry submit"}`
      );
    }
  };

  const handleWakePreview = async () => {
    if (previewBusy) return;
    setPreviewBusy("wake");
    setPreviewError(null);
    try {
      await flushChanges();
      const res = await apiFetch<PreviewStatusPayload>(
        `/api/sessions/${sessionId}/preview/wake`,
        { method: "POST" }
      );
      setPreviewState(res);
      setPreviewIdleLeft(res.idleSecondsRemaining);
      setPreviewSyncBadge(`Synced rev ${res.lastSyncedRevision ?? revisionRef.current}`);
      setIframeSeq((s) => s + 1);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : "Failed to boot virtual browser");
    } finally {
      setPreviewBusy(null);
    }
  };

  const handleSleepPreview = async () => {
    if (previewBusy) return;
    setPreviewBusy("sleep");
    setPreviewError(null);
    try {
      const res = await apiFetch<PreviewStatusPayload>(
        `/api/sessions/${sessionId}/preview/sleep`,
        { method: "POST" }
      );
      setPreviewState(res);
      setPreviewIdleLeft(0);
      setPreviewSyncBadge(null);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : "Failed to sleep preview");
    } finally {
      setPreviewBusy(null);
    }
  };

  const handleResetPreviewDb = async () => {
    if (previewBusy) return;
    setPreviewBusy("reset");
    setPreviewError(null);
    try {
      await apiFetch(`/api/sessions/${sessionId}/preview/reset-db`, {
        method: "POST",
      });
      setPreviewSyncBadge("Sample DB Reset");
      setPreviewIdleLeft(600);
      setIframeSeq((s) => s + 1);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : "Failed to reset sample DB");
    } finally {
      setPreviewBusy(null);
    }
  };

  const handleSendAi = async () => {
    const trimmed = aiInput.trim();
    if (!trimmed || aiSending || !data) return;
    setAiError(null);
    setAiSending(true);

    try {
      // Flush pending autosave edits first so AI sees the candidate's latest saved code
      await flushChanges();

      const optimisticUser: AiChatMessage = {
        id: `tmp-u-${Date.now()}`,
        sender: "USER",
        content: trimmed,
        attachedFiles: aiAttachedFiles,
        policyAction: null,
        citations: [],
      };
      setAiMessages((prev) => [...prev, optimisticUser]);
      setAiInput("");

      const res = await apiFetch<{
        aiMessagesUsed: number;
        message: AiChatMessage;
      }>(`/api/sessions/${sessionId}/ai/messages`, {
        method: "POST",
        body: JSON.stringify({
          message: trimmed,
          attachedFiles: aiAttachedFiles,
          activeFilePath: activePath,
        }),
      });

      setAiUsed(res.aiMessagesUsed);
      setAiMessages((prev) => [...prev, res.message]);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "AI Tutor request failed");
    } finally {
      setAiSending(false);
    }
  };

  const handleCodeChange = (nextContent: string) => {
    if (!activePath) return;
    setFiles((prev) =>
      prev.map((f) =>
        f.path === activePath ? { ...f, content: nextContent, isModified: true } : f
      )
    );
    setDirtyMap((prev) => ({ ...prev, [activePath]: nextContent }));
    scheduleAutosave();
  };

  const handleCreateNewFile = async () => {
    if (!newFileInput || !data) return;
    const cleaned = newFileInput.trim().replace(/^\/+/, "");
    setNewFileInput(null);
    if (!isPathCreatable(cleaned, data.assessment.creatableRoots, data.assessment.lockedPaths)) {
      terminalApiRef.current?.writeLine(
        `\x1b[31mCannot create ${cleaned}:\x1b[0m allowed roots: ${data.assessment.creatableRoots.join(", ")}`
      );
      return;
    }

    const initialContent = "// Created in BuildGrid\n";
    setFiles((prev) => {
      if (prev.some((f) => f.path === cleaned)) return prev;
      return [
        ...prev,
        { path: cleaned, content: initialContent, locked: false, isModified: true, isCustom: true },
      ].sort((a, b) => a.path.localeCompare(b.path));
    });
    if (!openTabs.includes(cleaned)) setOpenTabs((t) => [...t, cleaned]);
    setActivePath(cleaned);
    await flushChanges({ [cleaned]: initialContent }, []);
  };

  const handleDeleteCustomFile = async (targetPath: string) => {
    setFiles((prev) => prev.filter((f) => f.path !== targetPath));
    setOpenTabs((prev) => {
      const next = prev.filter((p) => p !== targetPath);
      if (activePath === targetPath && next.length > 0) setActivePath(next[0]!);
      return next;
    });
    await flushChanges({}, [targetPath]);
  };

  const handleTerminalCommand = useCallback(
    (cmd: string, write: (out: string) => void) => {
      void (async () => {
        try {
          await flushChanges();
          const res = await apiFetch<{
            exitCode: number;
            output: string;
            triggerRun?: boolean;
            evaluationRunId?: string;
          }>(`/api/sessions/${sessionId}/terminal/exec`, {
            method: "POST",
            body: JSON.stringify({ command: cmd }),
          });
          write(res.output);
          if (res.triggerRun && res.evaluationRunId) {
            setCooldownLeft(data?.session.runCooldownSec ?? 20);
            void attachRunStream(res.evaluationRunId);
          }
        } catch (err) {
          write(err instanceof Error ? err.message : "Terminal execution failed");
        }
      })();
    },
    [apiFetch, attachRunStream, data?.session.runCooldownSec, flushChanges, sessionId]
  );

  if (authLoading || (!data && !loadError)) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#07090B]">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#07090B] p-6">
        <div className="max-w-md rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-300">
          <div className="mb-2 flex items-center gap-2 font-semibold">
            <AlertCircle className="h-4 w-4" />
            Unable to load workspace
          </div>
          <p>{loadError ?? "Session missing"}</p>
          <Link href="/assessments" className="mt-4 inline-block text-emerald-400 underline">
            Back to assessments
          </Link>
        </div>
      </div>
    );
  }

  const activeFile = files.find((f) => f.path === activePath) ?? files[0]!;
  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const secs = String(secondsLeft % 60).padStart(2, "0");
  const readOnly =
    data.session.status !== "ACTIVE" ||
    secondsLeft === 0 ||
    isPathLocked(activeFile.path, data.assessment.lockedPaths);

  const passedCount = data.assessment.testCases.filter(
    (tc) => testResults[tc.title]?.status === "PASSED"
  ).length;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#07090B] text-zinc-100">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#18221D] bg-[#0D1114] px-4">
        <div className="flex items-center gap-3">
          <Link href="/assessments" className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <Code2 className="h-3.5 w-3.5" />
            </span>
            <span className="text-sm font-semibold">
              Build<span className="text-emerald-400">Grid</span>
            </span>
          </Link>
          <span className="text-xs text-zinc-500">/</span>
          <span className="text-xs font-medium text-zinc-300">{data.assessment.title}</span>
        </div>

        <div className="flex items-center gap-2.5 font-mono text-xs">
          <span className="rounded-full border border-[#18221D] bg-[#07090B] px-2.5 py-1 text-zinc-400">
            Attempt {data.session.attemptNumber}/{data.session.maxAttempts}
          </span>
          <span
            className={`rounded-full border px-2.5 py-1 ${
              saveState === "conflict" || saveState === "error"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                : saveState === "saving"
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                  : "border-[#18221D] bg-[#07090B] text-zinc-400"
            }`}
          >
            {saveState === "saving"
              ? "Saving..."
              : saveState === "conflict"
                ? "Conflict (Reload)"
                : saveState === "error"
                  ? "Save Failed"
                  : `Saved (rev ${revision})`}
          </span>
          <span
            className={`rounded-full border px-2.5 py-1 ${
              isRunningTests
                ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                : cooldownLeft > 0
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                  : "border-[#18221D] bg-[#07090B] text-emerald-400"
            }`}
          >
            {isRunningTests
              ? `${runPhase ?? "RUNNING"}...`
              : cooldownLeft > 0
                ? `Cooldown ${cooldownLeft}s`
                : "Run Ready"}
          </span>
          <span
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${
              secondsLeft < 60
                ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                : secondsLeft < 300
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                  : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
            }`}
          >
            <Clock className="h-3 w-3" />
            {mins}:{secs}
          </span>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Explorer */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-[#18221D] bg-[#0D1114]">
          <div className="flex items-center justify-between border-b border-[#18221D] px-3 py-2">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Explorer
            </span>
            <button
              type="button"
              onClick={() => setNewFileInput("backend/")}
              title="Create new file inside backend/"
              className="rounded p-1 text-zinc-400 transition hover:bg-[#12181D] hover:text-emerald-400"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {newFileInput !== null && (
            <div className="border-b border-[#18221D] p-2">
              <input
                autoFocus
                value={newFileInput}
                onChange={(e) => setNewFileInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateNewFile();
                  if (e.key === "Escape") setNewFileInput(null);
                }}
                placeholder="backend/utils/helper.js"
                className="w-full rounded border border-emerald-500/50 bg-[#07090B] px-2 py-1 font-mono text-xs text-zinc-100 outline-none"
              />
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-2 font-mono text-xs">
            <div className="mb-1 flex items-center gap-1.5 px-1.5 py-1 text-zinc-400">
              <Folder className="h-3.5 w-3.5 text-emerald-500/70" />
              <span>{data.assessment.slug}</span>
            </div>
            {files.map((f) => {
              const selected = f.path === activeFile.path;
              return (
                <div
                  key={f.path}
                  className={`group flex items-center justify-between rounded-md px-2 py-1.5 transition ${
                    selected
                      ? "bg-emerald-500/12 text-emerald-300"
                      : "text-zinc-400 hover:bg-[#12181D] hover:text-zinc-200"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (!openTabs.includes(f.path)) setOpenTabs((t) => [...t, f.path]);
                      setActivePath(f.path);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left"
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{f.path}</span>
                  </button>
                  {f.locked ? (
                    <Lock className="h-3 w-3 shrink-0 text-amber-400/70" />
                  ) : f.isCustom ? (
                    <button
                      type="button"
                      onClick={() => void handleDeleteCustomFile(f.path)}
                      title="Delete custom file"
                      className="hidden rounded p-0.5 text-zinc-500 hover:text-rose-400 group-hover:inline-flex"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  ) : f.isModified ? (
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                  ) : null}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Center Editor + Terminal / Virtual Browser */}
        <section className="flex min-w-0 flex-1 flex-col">
          {data.assessment.hasPreviewSupport ? (
            <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#18221D] bg-[#0D1114] px-3">
              <div className="inline-flex rounded-lg border border-[#18221D] bg-[#07090B] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setCenterMode("code")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${
                    centerMode === "code"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  Code / Terminal
                </button>
                <button
                  type="button"
                  onClick={() => setCenterMode("preview")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${
                    centerMode === "preview"
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" />
                  Virtual Browser
                  {previewState?.status === "RUNNING" ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  ) : null}
                </button>
              </div>

              <div className="flex items-center gap-2 font-mono text-[11px]">
                {previewSyncBadge && previewState?.status === "RUNNING" ? (
                  <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                    {previewSyncBadge}
                  </span>
                ) : null}
                {previewState?.status === "RUNNING" ? (
                  <span className="text-zinc-400">
                    Auto-sleep {String(Math.floor(previewIdleLeft / 60)).padStart(2, "0")}:
                    {String(previewIdleLeft % 60).padStart(2, "0")}
                  </span>
                ) : (
                  <span className="text-zinc-500">Preview Sleeping</span>
                )}
              </div>
            </div>
          ) : null}

          <div className={centerMode === "code" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
            <div className="flex h-9 shrink-0 items-center overflow-x-auto border-b border-[#18221D] bg-[#0D1114]">
              {openTabs.map((tabPath) => {
                const active = tabPath === activeFile.path;
                const dirty = Boolean(dirtyMap[tabPath]);
                return (
                  <div
                    key={tabPath}
                    onClick={() => setActivePath(tabPath)}
                    className={`flex h-full cursor-pointer items-center gap-2 border-r border-[#18221D] px-3 font-mono text-xs transition ${
                      active
                        ? "border-t-2 border-t-emerald-400 bg-[#07090B] text-emerald-300"
                        : "text-zinc-400 hover:bg-[#12181D]"
                    }`}
                  >
                    <span>{tabPath.split("/").pop()}</span>
                    {dirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                    {openTabs.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenTabs((prev) => {
                            const next = prev.filter((p) => p !== tabPath);
                            if (activePath === tabPath && next.length > 0) setActivePath(next[0]!);
                            return next;
                          });
                        }}
                        className="rounded p-0.5 opacity-60 hover:bg-[#18221D] hover:opacity-100"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="min-h-0 flex-1">
              <CodeEditor
                filePath={activeFile.path}
                value={activeFile.content}
                readOnly={readOnly}
                jumpToLine={jumpToLine}
                onChange={handleCodeChange}
                onSaveShortcut={() => void flushChanges()}
              />
            </div>

            <div className="flex h-52 shrink-0 flex-col border-t border-[#18221D] bg-[#07090B]">
              <div className="flex items-center justify-between border-b border-[#18221D] bg-[#0D1114] px-3 py-1.5">
                <span className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  <Terminal className="h-3 w-3 text-emerald-400" />
                  Terminal
                </span>
                <span className="font-mono text-[11px] text-zinc-500">
                  Isolated Docker + MongoDB sandbox runner
                </span>
              </div>
              <div className="min-h-0 flex-1">
                <TerminalPanel
                  onCommand={handleTerminalCommand}
                  registerApi={(api) => {
                    terminalApiRef.current = api;
                  }}
                />
              </div>
            </div>
          </div>

          {data.assessment.hasPreviewSupport && centerMode === "preview" ? (
            <div className="flex min-h-0 flex-1 flex-col bg-[#07090B]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#18221D] bg-[#0D1114] px-3 py-2">
                <div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-[#18221D] bg-[#07090B] px-3 py-1.5 font-mono text-xs text-zinc-400">
                  <Globe className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span className="truncate">
                    {previewState?.status === "RUNNING" && previewState.previewUrl
                      ? previewState.previewUrl
                      : `isolated-preview://${data.assessment.slug}.local/`}
                  </span>
                </div>

                {previewState?.status === "RUNNING" ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setIframeSeq((s) => s + 1)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#18221D] bg-[#07090B] px-2.5 py-1.5 text-xs text-zinc-300 hover:border-emerald-500/40"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Reload
                    </button>
                    <button
                      type="button"
                      disabled={previewBusy !== null}
                      onClick={() => void handleResetPreviewDb()}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset Sample DB
                    </button>
                    <button
                      type="button"
                      disabled={previewBusy !== null}
                      onClick={() => void handleSleepPreview()}
                      className="inline-flex items-center gap-1 rounded-md border border-[#18221D] bg-[#07090B] px-2.5 py-1.5 text-xs text-zinc-400 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
                    >
                      <Moon className="h-3.5 w-3.5" />
                      Sleep
                    </button>
                  </div>
                ) : null}
              </div>

              {previewError ? (
                <div className="mx-4 mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {previewError}
                </div>
              ) : null}

              {previewState?.status === "RUNNING" && previewState.previewUrl ? (
                <div className="relative min-h-0 flex-1">
                  <iframe
                    key={`${previewState.previewToken}-${iframeSeq}`}
                    src={previewState.previewUrl}
                    sandbox="allow-scripts allow-forms allow-same-origin"
                    title="BuildGrid Isolated Virtual Browser"
                    className="h-full w-full border-0 bg-[#080b0e]"
                  />
                </div>
              ) : (
                <div className="flex flex-1 items-center justify-center p-6">
                  <div className="max-w-md rounded-2xl border border-[#18221D] bg-[#0D1114] p-7 text-center">
                    <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                      <Globe className="h-6 w-6" />
                    </div>
                    <h2 className="text-base font-semibold text-zinc-100">
                      On-Demand Virtual Browser Preview
                    </h2>
                    <p className="mt-2 text-xs leading-relaxed text-zinc-400">
                      Boots a private Express + MongoDB + UI sandbox synced to your latest editor
                      files. Runs on an isolated origin, uses its own sample DB (separate from{" "}
                      <code className="text-emerald-300">Run Tests</code>), and auto-sleeps after 10
                      minutes of inactivity.
                    </p>
                    <button
                      type="button"
                      disabled={previewBusy !== null}
                      onClick={() => void handleWakePreview()}
                      className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
                    >
                      {previewBusy === "wake" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      {previewBusy === "wake"
                        ? "Booting Container & MongoDB (~4s)..."
                        : "Boot Virtual Browser"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </section>

        {/* Right AI Assistant + Test Cases */}
        <aside className="flex w-88 shrink-0 flex-col border-l border-[#18221D] bg-[#0D1114]">
          <div className="flex min-h-0 flex-1 flex-col border-b border-[#18221D]">
            <div className="flex items-center justify-between border-b border-[#18221D] px-3.5 py-2.5">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                <Bot className="h-4 w-4 text-emerald-400" />
                AI Assistant
              </span>
              <span className="font-mono text-[11px] text-zinc-500">
                {Math.max(0, data.session.aiQuota - aiUsed)}/{data.session.aiQuota} left
              </span>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-3 text-xs">
              {aiMessages.length === 0 && (
                <div className="rounded-lg border border-dashed border-[#18221D] bg-[#07090B] p-3 text-zinc-400">
                  Ask how a module works, where a function is called, or what a test checks.
                  Attach any file below to focus the tutor.
                </div>
              )}

              {aiMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-lg border p-2.5 leading-relaxed ${
                    msg.sender === "USER"
                      ? "border-[#18221D] bg-[#12181D] text-zinc-200"
                      : msg.policyAction === "REFUSED" || msg.policyAction === "HINT_DOWNGRADED"
                        ? "border-amber-500/30 bg-amber-500/5 text-zinc-200"
                        : "border-emerald-500/20 bg-[#07090B] text-zinc-300"
                  }`}
                >
                  {msg.attachedFiles && msg.attachedFiles.length > 0 && (
                    <div className="mb-1.5 flex flex-wrap gap-1">
                      {msg.attachedFiles.map((path) => (
                        <span
                          key={path}
                          className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300"
                        >
                          @{path.split("/").pop()}
                        </span>
                      ))}
                    </div>
                  )}

                  {(msg.policyAction === "HINT_DOWNGRADED" || msg.policyAction === "REFUSED") && (
                    <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-amber-400">
                      {msg.policyAction === "REFUSED" ? "Policy Refusal" : "Guided Hint Only"}
                    </div>
                  )}

                  <p className="whitespace-pre-wrap">{msg.content}</p>

                  {msg.citations && msg.citations.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {msg.citations.map((cit, idx) => (
                        <button
                          key={`${cit.filePath}:${cit.startLine}:${idx}`}
                          type="button"
                          onClick={() => {
                            if (!openTabs.includes(cit.filePath)) {
                              setOpenTabs((t) => [...t, cit.filePath]);
                            }
                            setActivePath(cit.filePath);
                            setJumpToLine({ line: cit.startLine, seq: Date.now() });
                          }}
                          className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10.5px] text-emerald-300 transition hover:bg-emerald-500/20"
                        >
                          {cit.filePath.split("/").pop()}:L{cit.startLine}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="border-t border-[#18221D] p-2.5">
              {aiError && (
                <div className="mb-2 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300">
                  {aiError}
                </div>
              )}

              {aiAttachedFiles.length > 0 && (
                <div className="mb-1.5 flex flex-wrap gap-1">
                  {aiAttachedFiles.map((fPath) => (
                    <span
                      key={fPath}
                      className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300"
                    >
                      @{fPath.split("/").pop()}
                      <button
                        type="button"
                        onClick={() =>
                          setAiAttachedFiles((prev) => prev.filter((p) => p !== fPath))
                        }
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="mb-1.5 flex items-center gap-1.5">
                <Paperclip className="h-3 w-3 text-zinc-500" />
                <select
                  value=""
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val && !aiAttachedFiles.includes(val) && aiAttachedFiles.length < 5) {
                      setAiAttachedFiles((prev) => [...prev, val]);
                    }
                  }}
                  className="w-full rounded border border-[#18221D] bg-[#07090B] px-2 py-1 font-mono text-[11px] text-zinc-300 outline-none focus:border-emerald-500"
                >
                  <option value="">Attach file (active file auto-included)</option>
                  {files
                    .filter((f) => !f.path.startsWith("test/"))
                    .map((f) => (
                      <option key={f.path} value={f.path}>
                        {f.path}
                      </option>
                    ))}
                </select>
              </div>

              <div className="flex gap-1.5">
                <input
                  value={aiInput}
                  disabled={aiSending || aiUsed >= data.session.aiQuota}
                  onChange={(e) => setAiInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSendAi();
                  }}
                  placeholder={
                    aiUsed >= data.session.aiQuota
                      ? "AI message quota reached"
                      : "Ask about call flow, code, or tests..."
                  }
                  className="flex-1 rounded-lg border border-[#18221D] bg-[#07090B] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500 disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={aiSending || aiUsed >= data.session.aiQuota || !aiInput.trim()}
                  onClick={() => void handleSendAi()}
                  className="rounded-lg bg-emerald-500 px-2.5 py-1.5 text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
                >
                  {aiSending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-col bg-[#0D1114] p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Test Cases
              </span>
              <span className="font-mono text-xs text-emerald-400">
                {passedCount} / {data.assessment.testCases.length}
              </span>
            </div>

            <div className="mb-3.5 max-h-52 space-y-1.5 overflow-y-auto">
              {data.assessment.testCases.map((tc) => {
                const res = testResults[tc.title];
                const isOpen = expandedTest === tc.id;
                const passed = res?.status === "PASSED";
                const failed = res?.status === "FAILED";

                return (
                  <div
                    key={tc.id}
                    className="rounded-md border border-[#18221D] bg-[#07090B] text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedTest(isOpen ? null : tc.id)}
                      className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {passed ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : failed ? (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                        ) : (
                          <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-zinc-700" />
                        )}
                        <span className="truncate text-zinc-300">{tc.title}</span>
                      </span>
                      {res?.failureSummary &&
                        (isOpen ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        ))}
                    </button>
                    {isOpen && res?.failureSummary && (
                      <pre className="max-h-28 overflow-auto border-t border-[#18221D] px-2.5 py-2 font-mono text-[10.5px] text-rose-300">
                        {res.failureSummary}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isRunningTests || cooldownLeft > 0}
                onClick={() => void handleRunTests()}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isRunningTests ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
                {isRunningTests
                  ? "Running..."
                  : cooldownLeft > 0
                    ? `Wait ${cooldownLeft}s`
                    : "Run Tests"}
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowSubmitModal(true)}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Submit
              </button>
            </div>
          </div>
        </aside>
      </div>

      {showSubmitModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-[#18221D] bg-[#0D1114] p-6 shadow-2xl">
            <h2 className="text-lg font-semibold text-zinc-100">Submit final attempt?</h2>
            <p className="mt-2 text-sm text-zinc-400">
              Your workspace will lock immediately and all {data.assessment.testCases.length} public
              test cases will be graded inside an isolated Docker + MongoDB sandbox.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowSubmitModal(false)}
                className="rounded-lg border border-[#18221D] bg-[#07090B] px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-[#12181D]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleSubmitFinal()}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
