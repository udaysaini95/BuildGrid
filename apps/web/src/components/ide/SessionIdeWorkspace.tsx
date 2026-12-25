"use client";

import { isPathCreatable, isPathLocked } from "@buildgrid/shared";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Clock,
  Code2,
  FileCode2,
  FilePlus2,
  Folder,
  Loader2,
  Lock,
  Paperclip,
  Play,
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
    testCases: Array<{ id: string; externalId: string; title: string; briefSummary: string }>;
  };
  revision: number;
  files: SessionFile[];
}

export function SessionIdeWorkspace({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const { user, isLoading: authLoading, apiFetch } = useAuth();

  const [data, setData] = useState<SessionPayload | null>(null);
  const [files, setFiles] = useState<SessionFile[]>([]);
  const [revision, setRevision] = useState(1);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activePath, setActivePath] = useState("");
  const [dirtyMap, setDirtyMap] = useState<Record<string, string>>({});
  const [saveState, setSaveState] = useState<"saved" | "saving" | "conflict" | "error">("saved");
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [newFileInput, setNewFileInput] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const terminalApiRef = useRef<{ writeLine: (text: string) => void } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef<Record<string, string>>({});
  const revisionRef = useRef<number>(1);
  dirtyRef.current = dirtyMap;
  revisionRef.current = revision;

  const fetchSession = useCallback(async () => {
    try {
      const payload = await apiFetch<SessionPayload>(`/api/sessions/${sessionId}`);
      setData(payload);
      setFiles(payload.files);
      setRevision(payload.revision);
      revisionRef.current = payload.revision;
      setSecondsLeft(payload.session.secondsRemaining);
      setSaveState("saved");
      setDirtyMap({});

      const firstUnlocked =
        payload.files.find((f) => !f.locked && f.path.endsWith(".js")) ?? payload.files[0];
      if (firstUnlocked) {
        setOpenTabs((prev) => (prev.length > 0 ? prev : [firstUnlocked.path]));
        setActivePath((prev) => prev || firstUnlocked.path);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load session workspace");
    }
  }, [apiFetch, sessionId]);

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
    }, 1000);
    return () => clearInterval(id);
  }, [data]);

  const flushChanges = useCallback(
    async (explicitUpserts?: Record<string, string>, deletes?: string[]) => {
      const upserts = explicitUpserts ?? dirtyRef.current;
      const deleteList = deletes ?? [];
      if (Object.keys(upserts).length === 0 && deleteList.length === 0) return;

      setSaveState("saving");
      try {
        const res = await apiFetch<{ revision: number }>(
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

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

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
          const res = await apiFetch<{ exitCode: number; output: string }>(
            `/api/sessions/${sessionId}/terminal/exec`,
            {
              method: "POST",
              body: JSON.stringify({ command: cmd }),
            }
          );
          write(res.output);
        } catch (err) {
          write(err instanceof Error ? err.message : "Terminal execution failed");
        }
      })();
    },
    [apiFetch, flushChanges, sessionId]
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

        {/* Center Editor + Terminal */}
        <section className="flex min-w-0 flex-1 flex-col">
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
              onChange={handleCodeChange}
              onSaveShortcut={() => void flushChanges()}
            />
          </div>

          <div className="flex h-48 shrink-0 flex-col border-t border-[#18221D] bg-[#07090B]">
            <div className="flex items-center justify-between border-b border-[#18221D] bg-[#0D1114] px-3 py-1.5">
              <span className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <Terminal className="h-3 w-3 text-emerald-400" />
                Terminal
              </span>
              <span className="font-mono text-[11px] text-zinc-500">
                ls / cat / pwd / help connected live · Docker test runner connects in M3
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
                {data.session.aiQuota - data.session.aiMessagesUsed}/{data.session.aiQuota} left
              </span>
            </div>

            <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-zinc-500">
              AI Repository Tutor (Gemini + pgvector RAG + Call-Graph) activates in Milestone 4.
            </div>

            <div className="border-t border-[#18221D] p-2.5 opacity-60">
              <div className="mb-1.5 flex items-center gap-1.5">
                <Paperclip className="h-3 w-3 text-zinc-500" />
                <span className="font-mono text-[11px] text-zinc-400">Attach file (M4)</span>
              </div>
              <div className="flex gap-1.5">
                <input
                  disabled
                  placeholder="Available in Milestone 4..."
                  className="flex-1 rounded-lg border border-[#18221D] bg-[#07090B] px-2.5 py-1.5 text-xs text-zinc-500"
                />
                <button
                  type="button"
                  disabled
                  className="rounded-lg bg-emerald-500/40 px-2.5 py-1.5 text-zinc-950"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-col bg-[#0D1114] p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Test Cases
              </span>
              <span className="font-mono text-xs text-zinc-400">
                0 / {data.assessment.testCases.length}
              </span>
            </div>

            <div className="mb-3.5 max-h-44 space-y-1.5 overflow-y-auto">
              {data.assessment.testCases.map((tc) => (
                <div
                  key={tc.id}
                  title={tc.briefSummary}
                  className="flex items-center gap-2 rounded-md border border-[#18221D] bg-[#07090B] px-2.5 py-1.5 text-xs"
                >
                  <XCircle className="h-3.5 w-3.5 shrink-0 text-zinc-600" />
                  <span className="truncate text-zinc-300">{tc.title}</span>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() =>
                  terminalApiRef.current?.writeLine(
                    "\x1b[33mDocker + MongoDB sandbox worker connects in Milestone 3.\x1b[0m"
                  )
                }
                className="flex items-center justify-center gap-1.5 rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-orange-400"
              >
                <Play className="h-3.5 w-3.5" />
                Run Tests
              </button>
              <button
                type="button"
                onClick={() =>
                  terminalApiRef.current?.writeLine(
                    "\x1b[32mFinal scoring & 40m auto-submit connect in Milestone 3.\x1b[0m"
                  )
                }
                className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Submit
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
