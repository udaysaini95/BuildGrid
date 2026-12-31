"use client";

import { isPathLocked } from "@buildgrid/shared";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  Code2,
  FilePlus2,
  Paperclip,
  Play,
  Send,
  Terminal,
  X,
  XCircle,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileTreeExplorer } from "@/components/ide/FileTreeExplorer";
import { MarkdownViewer } from "@/components/ide/MarkdownViewer";

const CodeEditor = dynamic(
  () => import("@/components/ide/CodeEditor").then((m) => m.CodeEditor),
  { ssr: false }
);
const TerminalPanel = dynamic(
  () => import("@/components/ide/TerminalPanel").then((m) => m.TerminalPanel),
  { ssr: false }
);

interface IdeFile {
  path: string;
  content: string;
}

interface DemoTestCase {
  id: string;
  title: string;
  passed: boolean | null;
}

const LOCKED_PATTERNS = ["README.md", "test/**", "package.json", "buildgrid.json"];

const INITIAL_FILES: IdeFile[] = [
  {
    path: "backend/controllers/movieController.js",
    content: `import { Movie } from "../models/Movie.js";

export async function searchMovies(req, res) {
  try {
    const { q, genre, year } = req.query;
    // Implement search & filter logic here
    const results = await Movie.find({});
    return res.json({ movies: results });
  } catch (err) {
    return res.status(500).json({ error: "Search failed" });
  }
}
`,
  },
  {
    path: "backend/routes/movieRoutes.js",
    content: `import { Router } from "express";
import { searchMovies } from "../controllers/movieController.js";

const router = Router();
router.get("/movies/search", searchMovies);

export default router;
`,
  },
  {
    path: "backend/models/Movie.js",
    content: `import mongoose from "mongoose";

const movieSchema = new mongoose.Schema({
  title: { type: String, required: true, index: true },
  cast: [{ type: String }],
  genres: [{ type: String }],
  releaseYear: { type: Number },
  rating: { type: Number },
});

export const Movie = mongoose.model("Movie", movieSchema);
`,
  },
  {
    path: "test/search.test.js",
    content: `import { describe, it, expect } from "vitest";
// Locked test suite: candidates cannot modify this file.
describe("MovieDB Search", () => {
  it("Search by title", () => expect(true).toBe(true));
  it("Search by celebrity", () => expect(false).toBe(true));
  it("Filter by genre and year", () => expect(false).toBe(true));
});
`,
  },
  {
    path: "package.json",
    content: `{\n  "name": "moviedb-assessment",\n  "scripts": { "test": "vitest run" }\n}\n`,
  },
];

const INITIAL_TESTS: DemoTestCase[] = [
  { id: "t1", title: "Search by title", passed: true },
  { id: "t2", title: "Search by celebrity", passed: false },
  { id: "t3", title: "Filter by genre and year", passed: false },
];

interface ChatItem {
  id: string;
  sender: "USER" | "ASSISTANT";
  text: string;
  attached?: string[];
  citation?: { filePath: string; line: number };
}

export function IdeWorkspaceShell() {
  const [files, setFiles] = useState<IdeFile[]>(INITIAL_FILES);
  const [openTabs, setOpenTabs] = useState<string[]>([
    "backend/controllers/movieController.js",
  ]);
  const [activePath, setActivePath] = useState("backend/controllers/movieController.js");
  const [dirtyPaths, setDirtyPaths] = useState<Set<string>>(new Set());
  const [newFileInput, setNewFileInput] = useState<string | null>(null);
  const [jumpToLine, setJumpToLine] = useState<{ line: number; seq: number } | null>(null);

  const [secondsLeft, setSecondsLeft] = useState(40 * 60);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [tests, setTests] = useState<DemoTestCase[]>(INITIAL_TESTS);
  const [isRunning, setIsRunning] = useState(false);

  const [chatInput, setChatInput] = useState("");
  const [attachedFile, setAttachedFile] = useState<string>("");
  const [messages, setMessages] = useState<ChatItem[]>([
    {
      id: "m1",
      sender: "USER",
      text: "Where is searchMovies called?",
      attached: ["backend/controllers/movieController.js"],
    },
    {
      id: "m2",
      sender: "ASSISTANT",
      text: "`searchMovies` is wired to GET `/movies/search` inside `movieRoutes.js`. It reads query params and queries the `Movie` Mongoose model.",
      citation: { filePath: "backend/routes/movieRoutes.js", line: 5 },
    },
  ]);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const chatLastMsgRef = useRef<HTMLDivElement | null>(null);
  const prevDemoLastIdRef = useRef<string>("m2");

  useEffect(() => {
    const last = messages[messages.length - 1];
    if (!last || last.id === prevDemoLastIdRef.current) return;
    prevDemoLastIdRef.current = last.id;
    requestAnimationFrame(() => {
      const box = chatScrollRef.current;
      const msgEl = chatLastMsgRef.current;
      if (!box || !msgEl) return;
      if (last.sender === "ASSISTANT") {
        const cRect = box.getBoundingClientRect();
        const mRect = msgEl.getBoundingClientRect();
        box.scrollTo({
          top: Math.max(0, box.scrollTop + (mRect.top - cRect.top) - 10),
          behavior: "smooth",
        });
      } else {
        box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
      }
    });
  }, [messages]);

  const terminalApiRef = useRef<{ writeLine: (text: string) => void } | null>(null);

  useEffect(() => {
    const id = setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
      setCooldownLeft((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const activeFile = useMemo(
    () => files.find((f) => f.path === activePath) ?? files[0]!,
    [files, activePath]
  );

  const openFile = (path: string) => {
    if (!openTabs.includes(path)) setOpenTabs((t) => [...t, path]);
    setActivePath(path);
  };

  const closeTab = (path: string) => {
    setOpenTabs((prev) => {
      const next = prev.filter((p) => p !== path);
      if (activePath === path && next.length > 0) {
        setActivePath(next[next.length - 1]!);
      }
      return next;
    });
  };

  const handleCodeChange = (nextVal: string) => {
    setFiles((prev) =>
      prev.map((f) => (f.path === activeFile.path ? { ...f, content: nextVal } : f))
    );
    setDirtyPaths((prev) => new Set(prev).add(activeFile.path));
  };

  const handleCreateNewFile = () => {
    if (!newFileInput) return;
    const cleaned = newFileInput.trim().replace(/^\/+/, "");
    if (!cleaned.startsWith("backend/") || isPathLocked(cleaned, LOCKED_PATTERNS)) {
      setNewFileInput(null);
      return;
    }
    if (!files.some((f) => f.path === cleaned)) {
      setFiles((prev) => [...prev, { path: cleaned, content: "// New module\n" }]);
    }
    openFile(cleaned);
    setNewFileInput(null);
  };

  const handleRunTests = useCallback(() => {
    if (isRunning || cooldownLeft > 0) return;
    setIsRunning(true);
    setCooldownLeft(20);
    terminalApiRef.current?.writeLine(
      "\x1b[33m$ npm test\x1b[0m\r\nRunning tests inside isolated sandbox preview..."
    );

    setTimeout(() => {
      setIsRunning(false);
      const hasRegexOrCast = activeFile.content.includes("cast");
      setTests((prev) =>
        prev.map((t) =>
          t.id === "t2" ? { ...t, passed: hasRegexOrCast } : t
        )
      );
      terminalApiRef.current?.writeLine(
        hasRegexOrCast
          ? "\x1b[32m✓ Search by title\x1b[0m\r\n\x1b[32m✓ Search by celebrity\x1b[0m"
          : "\x1b[32m✓ Search by title\x1b[0m\r\n\x1b[31m✕ Search by celebrity\x1b[0m"
      );
    }, 900);
  }, [isRunning, cooldownLeft, activeFile.content]);

  const handleTerminalCommand = useCallback(
    (cmd: string, write: (text: string) => void) => {
      if (cmd === "help") {
        write("Allowed commands: npm test, ls, cat <path>, clear, help");
      } else if (cmd === "ls") {
        write(files.map((f) => f.path).join("\n"));
      } else if (cmd.startsWith("cat ")) {
        const target = cmd.slice(4).trim();
        const found = files.find((f) => f.path === target);
        write(found ? found.content : `cat: ${target}: No such file`);
      } else if (cmd === "npm test") {
        handleRunTests();
      } else {
        write(`\x1b[31mCommand blocked:\x1b[0m '${cmd}' (type 'help' for allowlisted commands)`);
      }
    },
    [files, handleRunTests]
  );

  const handleSendAi = () => {
    const trimmed = chatInput.trim();
    if (!trimmed) return;
    const isSolutionAsk = /write|solve|give.*code|fix.*for me/i.test(trimmed);
    setMessages((prev) => [
      ...prev,
      {
        id: `u-${Date.now()}`,
        sender: "USER",
        text: trimmed,
        attached: attachedFile ? [attachedFile] : undefined,
      },
      {
        id: `a-${Date.now() + 1}`,
        sender: "ASSISTANT",
        text: isSolutionAsk
          ? "I cannot write the solution patch, but inspect `Movie.js` fields (`title`, `cast`, `genres`, `releaseYear`) and check how `searchMovies` builds its filter query."
          : `Checked ${attachedFile || activeFile.path}: \`searchMovies\` maps Express query params to Mongoose queries on the \`Movie\` model.`,
        citation: { filePath: "backend/models/Movie.js", line: 3 },
      },
    ]);
    setChatInput("");
  };

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const secs = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#07090B] text-zinc-100">
      {/* Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[#18221D] bg-[#0D1114] px-4">
        <div className="flex items-center gap-3">
          <Link
            href="/assessments"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#18221D] bg-[#07090B] px-2.5 py-1 text-xs text-zinc-300 transition hover:border-zinc-700 hover:text-zinc-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back</span>
          </Link>
          <span className="h-4 w-px bg-[#18221D]" />
          <Link href="/assessments" className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <Code2 className="h-3.5 w-3.5" />
            </span>
            <span className="text-sm font-semibold">
              Build<span className="text-emerald-400">Grid</span>
            </span>
          </Link>
          <span className="text-xs text-zinc-500">/</span>
          <span className="text-xs font-medium text-zinc-300">
            MovieDB · IDE Shell Preview
          </span>
        </div>

        <div className="flex items-center gap-2.5 font-mono text-xs">
          <span className="rounded-full border border-[#18221D] bg-[#07090B] px-2.5 py-1 text-zinc-400">
            Attempt 1/3
          </span>
          <span className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
            <Clock className="h-3 w-3" />
            {mins}:{secs}
          </span>
          <span
            className={`rounded-full border px-2.5 py-1 ${
              cooldownLeft > 0
                ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                : "border-[#18221D] bg-[#07090B] text-emerald-400"
            }`}
          >
            {cooldownLeft > 0 ? `Cooldown ${cooldownLeft}s` : "Run Ready"}
          </span>
        </div>
      </header>

      {/* Main 5-pane body */}
      <div className="flex min-h-0 flex-1">
        {/* Left Explorer */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-[#18221D] bg-[#0D1114]">
          <div className="flex items-center justify-between border-b border-[#18221D] px-3 py-2">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Explorer
            </span>
            <button
              type="button"
              onClick={() => setNewFileInput("backend/")}
              title="New file in backend/"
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
                  if (e.key === "Enter") handleCreateNewFile();
                  if (e.key === "Escape") setNewFileInput(null);
                }}
                placeholder="backend/services/helper.js"
                className="w-full rounded border border-emerald-500/50 bg-[#07090B] px-2 py-1 font-mono text-xs text-zinc-100 outline-none"
              />
            </div>
          )}

          <FileTreeExplorer
            rootLabel="repository"
            files={files.map((f) => ({
              path: f.path,
              locked: isPathLocked(f.path, LOCKED_PATTERNS),
            }))}
            activePath={activeFile.path}
            onSelectFile={openFile}
          />
        </aside>

        {/* Center Editor + Terminal */}
        <section className="flex min-w-0 flex-1 flex-col">
          {/* Tabs */}
          <div className="flex h-9 shrink-0 items-center overflow-x-auto border-b border-[#18221D] bg-[#0D1114]">
            {openTabs.map((tabPath) => {
              const active = tabPath === activeFile.path;
              const dirty = dirtyPaths.has(tabPath);
              const fileName = tabPath.split("/").pop() ?? tabPath;
              return (
                <div
                  key={tabPath}
                  onClick={() => setActivePath(tabPath)}
                  className={`group flex h-full cursor-pointer items-center gap-2 border-r border-[#18221D] px-3 font-mono text-xs transition ${
                    active
                      ? "border-t-2 border-t-emerald-400 bg-[#07090B] text-emerald-300"
                      : "text-zinc-400 hover:bg-[#12181D]"
                  }`}
                >
                  <span>{fileName}</span>
                  {dirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                  {openTabs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tabPath);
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
              readOnly={isPathLocked(activeFile.path, LOCKED_PATTERNS)}
              jumpToLine={jumpToLine}
              onChange={handleCodeChange}
              onSaveShortcut={() => setDirtyPaths(new Set())}
            />
          </div>

          <div className="flex h-48 shrink-0 flex-col border-t border-[#18221D] bg-[#07090B]">
            <div className="flex items-center justify-between border-b border-[#18221D] bg-[#0D1114] px-3 py-1.5">
              <span className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <Terminal className="h-3 w-3 text-emerald-400" />
                Terminal
              </span>
              <span className="font-mono text-[11px] text-zinc-500">
                Milestone 1 shell preview (live Docker runner connects in M3)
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
          {/* AI Assistant */}
          <div className="flex min-h-0 flex-1 flex-col border-b border-[#18221D]">
            <div className="flex items-center justify-between border-b border-[#18221D] px-3.5 py-2.5">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
                <Bot className="h-4 w-4 text-emerald-400" />
                AI Assistant
              </span>
              <span className="font-mono text-[11px] text-zinc-500">20 msgs/attempt</span>
            </div>

            <div ref={chatScrollRef} className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
              {messages.map((m, idx) => (
                <div
                  key={m.id}
                  ref={idx === messages.length - 1 ? chatLastMsgRef : undefined}
                  className={`rounded-lg border p-2.5 leading-relaxed ${
                    m.sender === "USER"
                      ? "border-[#18221D] bg-[#12181D] text-zinc-200"
                      : "border-emerald-500/20 bg-[#07090B] text-zinc-300"
                  }`}
                >
                  {m.attached && m.attached.length > 0 && (
                    <div className="mb-1.5 flex flex-wrap gap-1">
                      {m.attached.map((path) => (
                        <span
                          key={path}
                          className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300"
                        >
                          @{path.split("/").pop()}
                        </span>
                      ))}
                    </div>
                  )}
                  {m.sender === "USER" ? (
                    <p className="whitespace-pre-wrap">{m.text}</p>
                  ) : (
                    <MarkdownViewer content={m.text} variant="compact" />
                  )}
                  {m.citation && (
                    <button
                      type="button"
                      onClick={() => {
                        openFile(m.citation!.filePath);
                        setJumpToLine({ line: m.citation!.line, seq: Date.now() });
                      }}
                      className="mt-2 inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300 transition hover:bg-emerald-500/20"
                    >
                      {m.citation.filePath}:L{m.citation.line}
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="border-t border-[#18221D] p-2.5">
              <div className="mb-1.5 flex items-center gap-1.5">
                <Paperclip className="h-3 w-3 text-zinc-500" />
                <select
                  value={attachedFile}
                  onChange={(e) => setAttachedFile(e.target.value)}
                  className="w-full rounded border border-[#18221D] bg-[#07090B] px-2 py-1 font-mono text-[11px] text-zinc-300 outline-none focus:border-emerald-500"
                >
                  <option value="">Attach file (defaults to active tab)</option>
                  {files.map((f) => (
                    <option key={f.path} value={f.path}>
                      {f.path}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-1.5">
                <input
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSendAi();
                  }}
                  placeholder="Ask about flows or test cases..."
                  className="flex-1 rounded-lg border border-[#18221D] bg-[#07090B] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-emerald-500"
                />
                <button
                  type="button"
                  onClick={handleSendAi}
                  className="rounded-lg bg-emerald-500 px-2.5 py-1.5 text-zinc-950 transition hover:bg-emerald-400"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Test Cases + Action Buttons */}
          <div className="flex shrink-0 flex-col bg-[#0D1114] p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Test Cases
              </span>
              <span className="font-mono text-xs text-emerald-400">
                {tests.filter((t) => t.passed).length} / {tests.length}
              </span>
            </div>

            <div className="mb-3.5 space-y-1.5">
              {tests.map((tc) => (
                <div
                  key={tc.id}
                  className="flex items-center gap-2 rounded-md border border-[#18221D] bg-[#07090B] px-2.5 py-1.5 text-xs"
                >
                  {tc.passed ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                  )}
                  <span className={tc.passed ? "text-zinc-200" : "text-zinc-400"}>
                    {tc.title}
                  </span>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isRunning || cooldownLeft > 0}
                onClick={handleRunTests}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-orange-400 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {isRunning
                  ? "Running..."
                  : cooldownLeft > 0
                    ? `Wait ${cooldownLeft}s`
                    : "Run Tests"}
              </button>
              <button
                type="button"
                onClick={() =>
                  terminalApiRef.current?.writeLine(
                    "\x1b[32mSubmit preview:\x1b[0m Final sandbox submission connects in Milestone 3."
                  )
                }
                className="rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
              >
                Submit
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
