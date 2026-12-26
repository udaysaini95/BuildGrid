"use client";

import {
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  Loader2,
  Lock,
  RotateCw,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";

type FileId =
  | "movieController.js"
  | "Movie.js"
  | "movieRoutes.js"
  | "movie.test.js"
  | "package.json";

interface TreeNode {
  id: string;
  label: string;
  kind: "folder" | "file";
  depth: number;
  expanded?: boolean;
  locked?: boolean;
  fileId?: FileId;
}

interface CodeLine {
  line: number;
  tokens: Array<{ text: string; tone: "kw" | "fn" | "str" | "cm" | "plain" | "num" }>;
}

const REPO_TREE: TreeNode[] = [
  { id: "root", label: "moviedb-search", kind: "folder", depth: 0, expanded: true },
  { id: "backend", label: "backend", kind: "folder", depth: 1, expanded: true },
  { id: "controllers", label: "controllers", kind: "folder", depth: 2, expanded: true },
  {
    id: "movieController",
    label: "movieController.js",
    kind: "file",
    depth: 3,
    fileId: "movieController.js",
  },
  { id: "models", label: "models", kind: "folder", depth: 2, expanded: true },
  { id: "Movie", label: "Movie.js", kind: "file", depth: 3, fileId: "Movie.js" },
  { id: "routes", label: "routes", kind: "folder", depth: 2, expanded: true },
  { id: "movieRoutes", label: "movieRoutes.js", kind: "file", depth: 3, fileId: "movieRoutes.js" },
  { id: "frontend", label: "frontend", kind: "folder", depth: 1, expanded: false, locked: true },
  { id: "test", label: "test", kind: "folder", depth: 1, expanded: true, locked: true },
  {
    id: "movieTest",
    label: "movie.test.js",
    kind: "file",
    depth: 2,
    locked: true,
    fileId: "movie.test.js",
  },
  {
    id: "pkg",
    label: "package.json",
    kind: "file",
    depth: 1,
    locked: true,
    fileId: "package.json",
  },
];

const FILE_SNIPPETS: Record<FileId, { path: string; lines: CodeLine[] }> = {
  "movieController.js": {
    path: "backend/controllers/movieController.js",
    lines: [
      {
        line: 14,
        tokens: [
          { text: "export async function ", tone: "kw" },
          { text: "searchMovies", tone: "fn" },
          { text: "(req, res) {", tone: "plain" },
        ],
      },
      {
        line: 15,
        tokens: [
          { text: "  const ", tone: "kw" },
          { text: "{ q, genre, minYear, maxYear } = req.query;", tone: "plain" },
        ],
      },
      {
        line: 16,
        tokens: [
          { text: "  const ", tone: "kw" },
          { text: "filter = {};", tone: "plain" },
        ],
      },
      {
        line: 17,
        tokens: [
          { text: "  if ", tone: "kw" },
          { text: "(q) {", tone: "plain" },
        ],
      },
      {
        line: 18,
        tokens: [
          { text: "    const ", tone: "kw" },
          { text: "regex = ", tone: "plain" },
          { text: "new RegExp", tone: "fn" },
          { text: "(q, ", tone: "plain" },
          { text: "'i'", tone: "str" },
          { text: ");", tone: "plain" },
        ],
      },
      {
        line: 19,
        tokens: [
          { text: "    filter.$or = [{ title: regex }, { cast: regex }];", tone: "plain" },
        ],
      },
      {
        line: 20,
        tokens: [{ text: "  }", tone: "plain" }],
      },
      {
        line: 21,
        tokens: [
          { text: "  const ", tone: "kw" },
          { text: "movies = ", tone: "plain" },
          { text: "await ", tone: "kw" },
          { text: "Movie.", tone: "plain" },
          { text: "find", tone: "fn" },
          { text: "(filter).sort({ rating: ", tone: "plain" },
          { text: "-1", tone: "num" },
          { text: " });", tone: "plain" },
        ],
      },
      {
        line: 22,
        tokens: [
          { text: "  return ", tone: "kw" },
          { text: "res.status(", tone: "plain" },
          { text: "200", tone: "num" },
          { text: ").json({ movies });", tone: "plain" },
        ],
      },
      {
        line: 23,
        tokens: [{ text: "}", tone: "plain" }],
      },
    ],
  },
  "Movie.js": {
    path: "backend/models/Movie.js",
    lines: [
      {
        line: 4,
        tokens: [
          { text: "const ", tone: "kw" },
          { text: "movieSchema = ", tone: "plain" },
          { text: "new ", tone: "kw" },
          { text: "mongoose.Schema({", tone: "fn" },
        ],
      },
      {
        line: 5,
        tokens: [
          { text: "  title: { type: String, required: ", tone: "plain" },
          { text: "true", tone: "num" },
          { text: " },", tone: "plain" },
        ],
      },
      {
        line: 6,
        tokens: [{ text: "  cast: [String],", tone: "plain" }],
      },
      {
        line: 7,
        tokens: [{ text: "  genres: [String],", tone: "plain" }],
      },
      {
        line: 8,
        tokens: [
          { text: "  releaseYear: { type: Number, required: ", tone: "plain" },
          { text: "true", tone: "num" },
          { text: " },", tone: "plain" },
        ],
      },
      {
        line: 9,
        tokens: [
          { text: "  reviews: [{ reviewerName: String, rating: Number }]", tone: "plain" },
        ],
      },
      {
        line: 10,
        tokens: [{ text: "});", tone: "plain" }],
      },
    ],
  },
  "movieRoutes.js": {
    path: "backend/routes/movieRoutes.js",
    lines: [
      {
        line: 1,
        tokens: [
          { text: "import ", tone: "kw" },
          { text: "{ Router } ", tone: "plain" },
          { text: "from ", tone: "kw" },
          { text: "'express'", tone: "str" },
          { text: ";", tone: "plain" },
        ],
      },
      {
        line: 10,
        tokens: [
          { text: "router.", tone: "plain" },
          { text: "get", tone: "fn" },
          { text: "(", tone: "plain" },
          { text: "'/movies'", tone: "str" },
          { text: ", listMovies);", tone: "plain" },
        ],
      },
      {
        line: 11,
        tokens: [
          { text: "router.", tone: "plain" },
          { text: "get", tone: "fn" },
          { text: "(", tone: "plain" },
          { text: "'/movies/search'", tone: "str" },
          { text: ", searchMovies);", tone: "plain" },
        ],
      },
      {
        line: 12,
        tokens: [
          { text: "router.", tone: "plain" },
          { text: "post", tone: "fn" },
          { text: "(", tone: "plain" },
          { text: "'/movies'", tone: "str" },
          { text: ", createMovie);", tone: "plain" },
        ],
      },
      {
        line: 13,
        tokens: [
          { text: "router.", tone: "plain" },
          { text: "post", tone: "fn" },
          { text: "(", tone: "plain" },
          { text: "'/movies/:id/reviews'", tone: "str" },
          { text: ", addMovieReview);", tone: "plain" },
        ],
      },
    ],
  },
  "movie.test.js": {
    path: "test/movie.test.js (locked)",
    lines: [
      {
        line: 53,
        tokens: [
          { text: "describe", tone: "fn" },
          { text: "(", tone: "plain" },
          { text: "'MovieDB API Assessment'", tone: "str" },
          { text: ", () => {", tone: "plain" },
        ],
      },
      {
        line: 61,
        tokens: [
          { text: "  it", tone: "fn" },
          { text: "(", tone: "plain" },
          { text: "'Search by title (case-insensitive)'", tone: "str" },
          { text: ", ", tone: "plain" },
          { text: "async ", tone: "kw" },
          { text: "() => {", tone: "plain" },
        ],
      },
      {
        line: 62,
        tokens: [
          { text: "    const ", tone: "kw" },
          { text: "res = ", tone: "plain" },
          { text: "await ", tone: "kw" },
          { text: "request(app).get(", tone: "plain" },
          { text: "'/api/movies/search?q=lantern'", tone: "str" },
          { text: ");", tone: "plain" },
        ],
      },
      {
        line: 63,
        tokens: [
          { text: "    expect(res.status).toBe(", tone: "plain" },
          { text: "200", tone: "num" },
          { text: ");", tone: "plain" },
        ],
      },
      {
        line: 64,
        tokens: [{ text: "  });", tone: "plain" }],
      },
      {
        line: 65,
        tokens: [{ text: "});", tone: "plain" }],
      },
    ],
  },
  "package.json": {
    path: "package.json (locked)",
    lines: [
      { line: 1, tokens: [{ text: "{", tone: "plain" }] },
      {
        line: 2,
        tokens: [
          { text: '  "name"', tone: "str" },
          { text: ": ", tone: "plain" },
          { text: '"moviedb-search"', tone: "str" },
          { text: ",", tone: "plain" },
        ],
      },
      {
        line: 4,
        tokens: [
          { text: '  "scripts"', tone: "str" },
          { text: ": { ", tone: "plain" },
          { text: '"test"', tone: "str" },
          { text: ": ", tone: "plain" },
          { text: '"vitest run"', tone: "str" },
          { text: " },", tone: "plain" },
        ],
      },
      {
        line: 5,
        tokens: [
          { text: '  "dependencies"', tone: "str" },
          { text: ': { "express": "^4.21", "mongoose": "^8.12" }', tone: "plain" },
        ],
      },
      { line: 6, tokens: [{ text: "}", tone: "plain" }] },
    ],
  },
};

const TEST_CASES = [
  { name: "List all movies with default sorting", duration: "38ms" },
  { name: "Search by title (case-insensitive)", duration: "64ms" },
  { name: "Search by celebrity in cast array", duration: "92ms" },
  { name: "Filter by genre and releaseYear range", duration: "114ms" },
  { name: "Create movie and prevent duplicate review", duration: "128ms" },
];

const TONE_CLASS: Record<CodeLine["tokens"][number]["tone"], string> = {
  kw: "text-amber-300",
  fn: "text-sky-300",
  str: "text-emerald-300",
  cm: "text-zinc-500 italic",
  num: "text-emerald-400",
  plain: "text-zinc-200",
};

const TOTAL_CYCLE_STEPS = 11;

export function HeroMacShowcase() {
  const [selectedFile, setSelectedFile] = useState<FileId>("movieController.js");
  const [step, setStep] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setStep((prev) => (prev + 1) % TOTAL_CYCLE_STEPS);
    }, 680);
    return () => clearInterval(timer);
  }, []);

  const allPassed = step >= TEST_CASES.length;
  const passedCount = allPassed ? TEST_CASES.length : step;
  const progressPercent = Math.round((passedCount / TEST_CASES.length) * 100);
  const activeSnippet = FILE_SNIPPETS[selectedFile];

  return (
    <div className="relative mx-auto w-full max-w-6xl">
      <div className="overflow-hidden rounded-xl border border-[#242830] bg-[#0e1014] shadow-[0_20px_50px_-24px_rgba(0,0,0,0.85)]">
        {/* macOS Window Bar */}
        <div className="flex items-center justify-between border-b border-[#1d2027] bg-[#14171c] px-4 py-2">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f56]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#ffbd2e]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#27c93f]" />
          </div>

          <div className="truncate px-3 font-mono text-[11px] text-zinc-400">
            {activeSnippet.path}
          </div>

          <div className="flex items-center gap-2">
            {allPassed ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/45 bg-emerald-500/12 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                <Check className="h-3 w-3" />
                Submitted
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
                <Loader2 className="h-3 w-3 animate-spin" />
                Running {Math.min(step + 1, TEST_CASES.length)}/{TEST_CASES.length}
              </span>
            )}
          </div>
        </div>

        {/* Horizontal 3-Pane Workspace: Repo Tree | Code Editor | Animated Test Runner */}
        <div className="grid grid-cols-1 lg:grid-cols-[230px_minmax(0,1fr)_360px]">
          {/* Pane 1: Repo Structure */}
          <div className="border-b border-[#1d2027] bg-[#0a0c10] p-3 lg:border-b-0 lg:border-r">
            <div className="mb-1.5 flex items-center justify-between px-1.5">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                Repo Structure
              </span>
              <span className="font-mono text-[10px] text-zinc-600">Node</span>
            </div>

            <div className="space-y-0.5 font-mono text-[11px]">
              {REPO_TREE.map((node) => {
                const isSelected = node.fileId !== undefined && node.fileId === selectedFile;
                const indentPx = node.depth * 10;

                if (node.kind === "folder") {
                  return (
                    <div
                      key={node.id}
                      style={{ paddingLeft: `${5 + indentPx}px` }}
                      className="flex items-center justify-between rounded py-0.5 pr-1.5 text-zinc-400"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        {node.expanded ? (
                          <ChevronDown className="h-3 w-3 shrink-0 text-zinc-600" />
                        ) : (
                          <ChevronRight className="h-3 w-3 shrink-0 text-zinc-600" />
                        )}
                        {node.expanded ? (
                          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-emerald-400/80" />
                        ) : (
                          <Folder className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        )}
                        <span className={node.depth === 0 ? "font-medium text-zinc-200" : ""}>
                          {node.label}
                        </span>
                      </span>
                      {node.locked ? (
                        <Lock className="h-2.5 w-2.5 shrink-0 text-zinc-600" />
                      ) : null}
                    </div>
                  );
                }

                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => node.fileId && setSelectedFile(node.fileId)}
                    style={{ paddingLeft: `${5 + indentPx}px` }}
                    className={`flex w-full items-center justify-between rounded py-0.5 pr-1.5 text-left transition ${
                      isSelected
                        ? "bg-emerald-500/12 text-emerald-300"
                        : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                    }`}
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <FileCode2
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isSelected ? "text-emerald-400" : "text-zinc-500"
                        }`}
                      />
                      <span className="truncate">{node.label}</span>
                    </span>
                    {node.locked ? (
                      <Lock className="h-2.5 w-2.5 shrink-0 text-zinc-600" />
                    ) : isSelected ? (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Pane 2: Active Code Preview */}
          <div className="overflow-x-auto border-b border-[#1d2027] bg-[#0d1015] p-3.5 lg:border-b-0 lg:border-r">
            <div className="mb-2 flex items-center justify-between font-mono text-[10px] text-zinc-500">
              <span>{selectedFile}</span>
              <span className="text-emerald-400/80">
                {selectedFile === "movie.test.js" || selectedFile === "package.json"
                  ? "locked"
                  : "auto-saved"}
              </span>
            </div>

            <div className="space-y-0.5 font-mono text-[11.5px] leading-[1.58]">
              {activeSnippet.lines.map((entry) => (
                <div key={entry.line} className="flex whitespace-pre">
                  <span className="w-6 shrink-0 select-none pr-3 text-right text-zinc-600">
                    {entry.line}
                  </span>
                  <span>
                    {entry.tokens.map((token, idx) => (
                      <span key={idx} className={TONE_CLASS[token.tone]}>
                        {token.text}
                      </span>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Pane 3: Animated Test Running Lines */}
          <div className="flex flex-col justify-between bg-[#0b0d11] p-3.5">
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-400">
                    Test Results
                  </span>
                  <span className="font-mono text-[10px] text-zinc-500">$ vitest run</span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-zinc-400">
                    {passedCount}/{TEST_CASES.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setStep(0)}
                    title="Replay test run"
                    className="rounded border border-[#20242c] bg-[#12151b] p-1 text-zinc-400 transition hover:border-emerald-500/40 hover:text-emerald-300"
                  >
                    <RotateCw className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {/* Slim progress strip */}
              <div className="mb-2.5 h-1 w-full overflow-hidden rounded-full bg-[#171a21]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-all duration-500"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>

              {/* Compact animated test rows */}
              <div className="space-y-1.5">
                {TEST_CASES.map((test, idx) => {
                  const isPassed = allPassed || idx < step;
                  const isRunning = !allPassed && idx === step;

                  return (
                    <div
                      key={test.name}
                      className={`relative flex items-center justify-between overflow-hidden rounded-lg border px-2.5 py-1.5 text-[11.5px] transition-all duration-300 ${
                        isPassed
                          ? "border-emerald-500/35 bg-emerald-500/[0.07] text-zinc-100"
                          : isRunning
                            ? "border-emerald-400/50 bg-emerald-500/[0.08] text-zinc-50 shadow-[0_0_20px_-8px_rgba(16,185,129,0.5)]"
                            : "border-[#1b1f27] bg-[#101319]/70 text-zinc-500"
                      }`}
                    >
                      {isRunning ? (
                        <span className="animate-test-scan pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-emerald-400/15 to-transparent" />
                      ) : null}

                      <div className="relative flex min-w-0 items-center gap-2">
                        {isPassed ? (
                          <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400">
                            <Check className="h-2.5 w-2.5" strokeWidth={3} />
                          </span>
                        ) : isRunning ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-400" />
                        ) : (
                          <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-zinc-700" />
                        )}
                        <span className="truncate font-medium">{test.name}</span>
                      </div>

                      <span
                        className={`relative ml-2 shrink-0 font-mono text-[10.5px] ${
                          isPassed
                            ? "text-zinc-400"
                            : isRunning
                              ? "text-emerald-300"
                              : "text-zinc-600"
                        }`}
                      >
                        {isPassed ? test.duration : isRunning ? "running" : "queued"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bottom Summary Pill */}
            <div
              className={`mt-2 flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-all duration-300 ${
                allPassed
                  ? "border-emerald-500/45 bg-emerald-500/[0.11] text-emerald-300 shadow-[0_0_22px_-10px_rgba(16,185,129,0.5)]"
                  : "border-[#1b1f27] bg-[#0f1217] text-zinc-500"
              }`}
            >
              {allPassed ? (
                <>
                  <Sparkles className="h-3 w-3 text-emerald-400" />
                  <span>All 5 Tests Passed! · Sandbox Verified</span>
                </>
              ) : (
                <span className="font-mono text-[10.5px]">
                  Running isolated Docker + MongoDB suite...
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
