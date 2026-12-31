"use client";

import { type PreviewStatusPayload, isPathCreatable, isPathLocked } from "@buildgrid/shared";
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  FilePlus2,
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
  X,
  XCircle,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { FileTreeExplorer } from "@/components/ide/FileTreeExplorer";
import { MarkdownViewer } from "@/components/ide/MarkdownViewer";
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
  const [isLeaving, setIsLeaving] = useState(false);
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
  const aiScrollRef = useRef<HTMLDivElement | null>(null);
  const aiLastMsgRef = useRef<HTMLDivElement | null>(null);
  const aiHydratedRef = useRef(false);
  const prevAiLastIdRef = useRef<string | null>(null);

  dirtyRef.current = dirtyMap;
  revisionRef.current = revision;
  tokenRef.current = accessToken;

  useEffect(() => {
    const container = aiScrollRef.current;
    if (!container) return;

    const lastMsg = aiMessages[aiMessages.length - 1];
    if (!aiHydratedRef.current) {
      aiHydratedRef.current = true;
      prevAiLastIdRef.current = lastMsg?.id ?? null;
      if (aiLastMsgRef.current) {
        const cRect = container.getBoundingClientRect();
        const mRect = aiLastMsgRef.current.getBoundingClientRect();
        container.scrollTop = Math.max(0, container.scrollTop + (mRect.top - cRect.top) - 10);
      }
      return;
    }

    if (lastMsg && lastMsg.id !== prevAiLastIdRef.current) {
      prevAiLastIdRef.current = lastMsg.id;
      requestAnimationFrame(() => {
        const box = aiScrollRef.current;
        const msgEl = aiLastMsgRef.current;
        if (!box || !msgEl) return;
        if (lastMsg.sender === "ASSISTANT") {
          const cRect = box.getBoundingClientRect();
          const mRect = msgEl.getBoundingClientRect();
          const top = Math.max(0, box.scrollTop + (mRect.top - cRect.top) - 10);
          box.scrollTo({ top, behavior: "smooth" });
        } else {
          box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
        }
      });
    } else if (aiSending) {
      requestAnimationFrame(() => {
        aiScrollRef.current?.scrollTo({
          top: aiScrollRef.current.scrollHeight,
          behavior: "smooth",
        });
      });
    }
  }, [aiMessages, aiSending]);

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
        aiHydratedRef.current = false;
        setAiUsed(aiHistory.aiMessagesUsed);
        setAiMessages(aiHistory.messages);
      } catch {
        aiHydratedRef.current = true;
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

      const readmeFile = payload.files.find((f) => f.path.toLowerCase() === "readme.md");
      const firstUnlocked =
        payload.files.find((f) => !f.locked && f.path.endsWith(".js")) ?? payload.files[0];
      const initialTabs = Array.from(
        new Set(
          [readmeFile?.path, firstUnlocked?.path].filter((p): p is string => Boolean(p))
        )
      );
      if (initialTabs.length > 0) {
        setOpenTabs((prev) => (prev.length > 0 ? prev : initialTabs));
        setActivePath((prev) => prev || initialTabs[0]!);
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
      setAiMessages((prev) => prev.filter((m) => !m.id.startsWith("tmp-u-")));
      setAiInput(trimmed);
      setAiError(err instanceof Error ? err.message : "AI Tutor request failed");
    } finally {
      setAiSending(false);
    }
  };

  const handleBack = async () => {
    if (isLeaving || !data) return;
    setIsLeaving(true);
    try {
      await flushChanges();
    } catch {
      // Navigate back cleanly even if flush fails
    } finally {
      router.push(`/assessments/${data.assessment.slug}`);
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
    async (cmd: string, write: (out: string) => void) => {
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
    },
    [apiFetch, attachRunStream, data?.session.runCooldownSec, flushChanges, sessionId]
  );

  if (authLoading || (!data && !loadError)) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#09090b]">
        <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#09090b] p-6">
        <div className="max-w-md rounded-lg border border-rose-500/30 bg-rose-500/10 p-5 text-xs text-rose-300">
          <div className="mb-1.5 flex items-center gap-2 font-medium">
            <AlertCircle className="h-4 w-4" />
            Unable to load workspace
          </div>
          <p>{loadError ?? "Session missing"}</p>
          <Link href="/assessments" className="mt-3 inline-block text-emerald-400 underline">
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
    <div className="flex h-screen flex-col overflow-hidden bg-[#09090b] text-zinc-100">
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-[#202328] bg-[#101114] px-4">
        <div className="flex min-w-0 items-center gap-2.5 text-xs">
          <button
            type="button"
            disabled={isLeaving}
            onClick={() => void handleBack()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded border border-[#202328] bg-[#09090b] px-2.5 py-1 text-zinc-300 transition hover:border-zinc-700 hover:text-zinc-100 disabled:opacity-60"
          >
            {isLeaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-400" />
            ) : (
              <ArrowLeft className="h-3.5 w-3.5" />
            )}
            <span>Back</span>
          </button>
          <span className="h-4 w-px bg-[#202328]" />
          <Link href="/assessments" className="flex shrink-0 items-center gap-2 font-semibold text-zinc-100">
            <span className="inline-block h-2 w-2 rounded-sm bg-emerald-500" />
            <span>BuildGrid</span>
          </Link>
          <span className="text-zinc-600">/</span>
          <span className="truncate font-medium text-zinc-300">{data.assessment.title}</span>
        </div>

        <div className="flex items-center gap-4 font-mono text-[11px]">
          <span className="text-zinc-500">
            Attempt {data.session.attemptNumber}/{data.session.maxAttempts}
          </span>
          <span
            className={
              saveState === "conflict" || saveState === "error"
                ? "text-rose-400"
                : saveState === "saving"
                  ? "text-amber-400"
                  : "text-zinc-500"
            }
          >
            {saveState === "saving"
              ? "Saving..."
              : saveState === "conflict"
                ? "Conflict (reload)"
                : saveState === "error"
                  ? "Save error"
                  : `Saved · r${revision}`}
          </span>
          <span
            className={
              isRunningTests || cooldownLeft > 0 ? "text-amber-400" : "text-emerald-400"
            }
          >
            {isRunningTests
              ? `${runPhase ?? "RUNNING"}...`
              : cooldownLeft > 0
                ? `Cooldown ${cooldownLeft}s`
                : "Ready"}
          </span>
          <span
            className={`flex items-center gap-1.5 rounded border px-2 py-0.5 tabular-nums ${
              secondsLeft < 60
                ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                : secondsLeft < 300
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                  : "border-[#202328] bg-[#09090b] text-zinc-200"
            }`}
          >
            <Clock className="h-3 w-3 text-zinc-400" />
            {mins}:{secs}
          </span>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Explorer */}
        <aside className="flex w-60 shrink-0 flex-col border-r border-[#202328] bg-[#101114]">
          <div className="flex items-center justify-between border-b border-[#202328] px-3 py-2">
            <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Files
            </span>
            <button
              type="button"
              onClick={() => setNewFileInput("backend/")}
              title="New file in backend/"
              className="rounded p-1 text-zinc-400 transition hover:bg-[#16181d] hover:text-zinc-200"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {newFileInput !== null && (
            <div className="border-b border-[#202328] p-2">
              <input
                autoFocus
                value={newFileInput}
                onChange={(e) => setNewFileInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateNewFile();
                  if (e.key === "Escape") setNewFileInput(null);
                }}
                placeholder="backend/utils/helper.js"
                className="w-full rounded border border-emerald-500/50 bg-[#09090b] px-2 py-1 font-mono text-xs text-zinc-100 outline-none"
              />
            </div>
          )}

          <FileTreeExplorer
            rootLabel={data.assessment.slug}
            files={files}
            activePath={activeFile.path}
            onSelectFile={(filePath) => {
              if (!openTabs.includes(filePath)) setOpenTabs((t) => [...t, filePath]);
              setActivePath(filePath);
            }}
            onDeleteCustomFile={(filePath) => void handleDeleteCustomFile(filePath)}
          />
        </aside>

        {/* Center Editor + Terminal / Virtual Browser */}
        <section className="flex min-w-0 flex-1 flex-col">
          {data.assessment.hasPreviewSupport ? (
            <div className="flex h-9 shrink-0 items-center justify-between border-b border-[#202328] bg-[#101114] px-3">
              <div className="inline-flex gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => setCenterMode("code")}
                  className={`border-b-2 py-2 font-medium transition ${
                    centerMode === "code"
                      ? "border-emerald-500 text-zinc-100"
                      : "border-transparent text-zinc-500 hover:text-zinc-300"
                  }`}
                >
                  Code & Terminal
                </button>
                <button
                  type="button"
                  onClick={() => setCenterMode("preview")}
                  className={`inline-flex items-center gap-1.5 border-b-2 py-2 font-medium transition ${
                    centerMode === "preview"
                      ? "border-emerald-500 text-zinc-100"
                      : "border-transparent text-zinc-500 hover:text-zinc-300"
                  }`}
                >
                  Virtual Browser
                  {previewState?.status === "RUNNING" ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  ) : null}
                </button>
              </div>

              <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-500">
                {previewSyncBadge && previewState?.status === "RUNNING" ? (
                  <span className="text-emerald-400">{previewSyncBadge}</span>
                ) : null}
                {previewState?.status === "RUNNING" ? (
                  <span>
                    · idle {String(Math.floor(previewIdleLeft / 60)).padStart(2, "0")}:
                    {String(previewIdleLeft % 60).padStart(2, "0")}
                  </span>
                ) : (
                  <span>Preview idle</span>
                )}
              </div>
            </div>
          ) : null}

          <div className={centerMode === "code" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
            <div className="flex h-8 shrink-0 items-center overflow-x-auto border-b border-[#202328] bg-[#101114]">
              {openTabs.map((tabPath) => {
                const active = tabPath === activeFile.path;
                const dirty = Boolean(dirtyMap[tabPath]);
                return (
                  <div
                    key={tabPath}
                    onClick={() => setActivePath(tabPath)}
                    className={`flex h-full cursor-pointer items-center gap-2 border-r border-[#202328] px-3 font-mono text-xs transition ${
                      active
                        ? "border-t-2 border-t-emerald-500 bg-[#09090b] text-zinc-100"
                        : "text-zinc-500 hover:bg-[#16181d] hover:text-zinc-300"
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
                        className="rounded p-0.5 opacity-60 hover:bg-[#202328] hover:opacity-100"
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

            <div className="flex h-52 shrink-0 flex-col border-t border-[#202328] bg-[#09090b]">
              <div className="flex items-center justify-between border-b border-[#202328] bg-[#101114] px-3 py-1">
                <span className="flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                  <Terminal className="h-3 w-3 text-emerald-400" />
                  Terminal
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
            <div className="flex min-h-0 flex-1 flex-col bg-[#09090b]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#202328] bg-[#101114] px-3 py-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-2 rounded border border-[#202328] bg-[#09090b] px-2.5 py-1 font-mono text-xs text-zinc-400">
                  <Globe className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  <span className="truncate">
                    {previewState?.status === "RUNNING" && previewState.previewUrl
                      ? previewState.previewUrl
                      : `preview://${data.assessment.slug}`}
                  </span>
                </div>

                {previewState?.status === "RUNNING" ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setIframeSeq((s) => s + 1)}
                      className="inline-flex items-center gap-1 rounded border border-[#202328] px-2.5 py-1 text-xs text-zinc-300 hover:border-zinc-700"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Reload
                    </button>
                    <button
                      type="button"
                      disabled={previewBusy !== null}
                      onClick={() => void handleResetPreviewDb()}
                      className="inline-flex items-center gap-1 rounded border border-[#202328] px-2.5 py-1 text-xs text-zinc-300 hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset DB
                    </button>
                    <button
                      type="button"
                      disabled={previewBusy !== null}
                      onClick={() => void handleSleepPreview()}
                      className="inline-flex items-center gap-1 rounded border border-[#202328] px-2.5 py-1 text-xs text-zinc-400 hover:border-zinc-700 hover:text-zinc-200 disabled:opacity-50"
                    >
                      <Moon className="h-3 w-3" />
                      Sleep
                    </button>
                  </div>
                ) : null}
              </div>

              {previewError ? (
                <div className="mx-4 mt-3 rounded border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {previewError}
                </div>
              ) : null}

              {previewState?.status === "RUNNING" && previewState.previewUrl ? (
                <div className="relative min-h-0 flex-1">
                  <iframe
                    key={`${previewState.previewToken}-${iframeSeq}`}
                    src={previewState.previewUrl}
                    sandbox="allow-scripts allow-forms allow-same-origin"
                    title="BuildGrid Preview"
                    className="h-full w-full border-0 bg-[#080b0e]"
                  />
                </div>
              ) : (
                <div className="flex flex-1 items-center justify-center p-6">
                  <div className="max-w-sm rounded-lg border border-[#202328] bg-[#101114] p-6 text-center">
                    <p className="text-sm font-medium text-zinc-200">Virtual Browser Sleeping</p>
                    <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                      Starts an isolated app container synced to your latest edits with its own
                      sample database.
                    </p>
                    <button
                      type="button"
                      disabled={previewBusy !== null}
                      onClick={() => void handleWakePreview()}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
                    >
                      {previewBusy === "wake" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      {previewBusy === "wake" ? "Booting..." : "Boot Preview"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </section>

        {/* Right AI Assistant + Test Cases */}
        <aside className="flex w-88 shrink-0 flex-col border-l border-[#202328] bg-[#101114]">
          <div className="flex min-h-0 flex-1 flex-col border-b border-[#202328]">
            <div className="flex items-center justify-between border-b border-[#202328] px-3 py-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                <Bot className="h-3.5 w-3.5 text-emerald-400" />
                AI Tutor
              </span>
              <span className="font-mono text-[11px] text-zinc-500">
                {Math.max(0, data.session.aiQuota - aiUsed)}/{data.session.aiQuota}
              </span>
            </div>

            <div ref={aiScrollRef} className="flex-1 space-y-2.5 overflow-y-auto p-3 text-xs">
              {aiMessages.length === 0 && (
                <p className="text-zinc-500">
                  Ask how a function works, where a symbol is called, or what a test expects.
                </p>
              )}

              {aiMessages.map((msg, msgIdx) => (
                <div
                  key={msg.id}
                  ref={msgIdx === aiMessages.length - 1 ? aiLastMsgRef : undefined}
                  className={`rounded-md border p-2.5 leading-relaxed ${
                    msg.sender === "USER"
                      ? "border-[#202328] bg-[#16181d] text-zinc-200"
                      : msg.policyAction === "REFUSED" || msg.policyAction === "HINT_DOWNGRADED"
                        ? "border-amber-500/30 bg-amber-500/5 text-zinc-200"
                        : "border-[#202328] bg-[#09090b] text-zinc-300"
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

                  {msg.sender === "USER" ? (
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                  ) : (
                    <MarkdownViewer content={msg.content} variant="compact" />
                  )}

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

              {aiSending && (
                <div className="flex items-center gap-2 rounded-md border border-[#202328] bg-[#09090b] px-2.5 py-2 text-xs text-zinc-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                  <span>Analyzing repository context...</span>
                </div>
              )}
            </div>

            <div className="border-t border-[#202328] p-2.5">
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
                      className="inline-flex items-center gap-1 rounded border border-[#202328] bg-[#09090b] px-1.5 py-0.5 font-mono text-[10px] text-emerald-300"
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
                  className="w-full rounded border border-[#202328] bg-[#09090b] px-2 py-1 font-mono text-[11px] text-zinc-300 outline-none focus:border-emerald-500"
                >
                  <option value="">Attach file (active auto-included)</option>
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
                      ? "AI quota reached"
                      : "Ask about code flow or tests..."
                  }
                  className="flex-1 rounded-md border border-[#202328] bg-[#09090b] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500 disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={aiSending || aiUsed >= data.session.aiQuota || !aiInput.trim()}
                  onClick={() => void handleSendAi()}
                  className="rounded-md bg-emerald-500 px-2.5 py-1.5 text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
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

          <div className="flex shrink-0 flex-col bg-[#101114] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Test Cases
              </span>
              <span className="font-mono text-xs text-emerald-400">
                {passedCount} / {data.assessment.testCases.length}
              </span>
            </div>

            <div className="mb-3 max-h-60 space-y-1.5 overflow-y-auto pr-0.5">
              {data.assessment.testCases.map((tc) => {
                const res = testResults[tc.title];
                const isOpen = expandedTest === tc.id;
                const passed = res?.status === "PASSED";
                const failed = res?.status === "FAILED";
                const hasDetails = Boolean(tc.briefSummary || res?.failureSummary);

                return (
                  <div
                    key={tc.id}
                    className="rounded border border-[#202328] bg-[#09090b] text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => hasDetails && setExpandedTest(isOpen ? null : tc.id)}
                      className="flex w-full items-start justify-between gap-2 px-2.5 py-2 text-left transition hover:bg-[#101318]"
                    >
                      <span className="flex min-w-0 items-start gap-2">
                        {passed ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : failed ? (
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                        ) : (
                          <span className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border border-zinc-700" />
                        )}
                        <span className="break-words text-left leading-snug text-zinc-200">
                          {tc.title}
                        </span>
                      </span>
                      <span className="mt-0.5 flex shrink-0 items-center gap-1.5">
                        {res?.durationMs != null && (
                          <span className="font-mono text-[10px] text-zinc-500">
                            {res.durationMs}ms
                          </span>
                        )}
                        {hasDetails &&
                          (isOpen ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                          ))}
                      </span>
                    </button>
                    {isOpen && hasDetails && (
                      <div className="space-y-1.5 border-t border-[#202328] px-2.5 py-2">
                        {tc.briefSummary && (
                          <p className="text-[11px] leading-relaxed text-zinc-400">
                            {tc.briefSummary}
                          </p>
                        )}
                        {res?.failureSummary && (
                          <pre className="max-h-28 overflow-auto rounded border border-rose-500/20 bg-rose-500/5 p-2 font-mono text-[10.5px] text-rose-300">
                            {res.failureSummary}
                          </pre>
                        )}
                      </div>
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
                className="flex items-center justify-center gap-1.5 rounded-md bg-orange-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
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
                className="flex items-center justify-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-50"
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
          <div className="w-full max-w-sm rounded-lg border border-[#202328] bg-[#101114] p-5 shadow-2xl">
            <h2 className="text-sm font-semibold text-zinc-100">Submit final attempt?</h2>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              Your workspace locks immediately and all {data.assessment.testCases.length} public test
              cases are graded inside an isolated Docker + MongoDB sandbox.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowSubmitModal(false)}
                className="rounded-md border border-[#202328] px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleSubmitFinal()}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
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
