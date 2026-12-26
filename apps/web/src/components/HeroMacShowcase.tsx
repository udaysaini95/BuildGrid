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
  | "app.js"
  | "frontend/index.html"
  | "frontend/app.js"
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
  { id: "appJs", label: "app.js", kind: "file", depth: 2, fileId: "app.js" },
  { id: "frontend", label: "frontend", kind: "folder", depth: 1, expanded: true, locked: true },
  {
    id: "frontHtml",
    label: "index.html",
    kind: "file",
    depth: 2,
    locked: true,
    fileId: "frontend/index.html",
  },
  {
    id: "frontApp",
    label: "app.js",
    kind: "file",
    depth: 2,
    locked: true,
    fileId: "frontend/app.js",
  },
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
        line: 12,
        tokens: [
          { text: "export async function ", tone: "kw" },
          { text: "searchMovies", tone: "fn" },
          { text: "(req, res) {", tone: "plain" },
        ],
      },
      {
        line: 13,
        tokens: [
          { text: "  const ", tone: "kw" },
          { text: "{ q, genre, minYear, maxYear } = req.query;", tone: "plain" },
        ],
      },
      {
        line: 14,
        tokens: [
          { text: "  const ", tone: "kw" },
          { text: "filter = {};", tone: "plain" },
        ],
      },
      {
        line: 15,
        tokens: [
          { text: "  if ", tone: "kw" },
          { text: "(q) {", tone: "plain" },
        ],
      },
      {
        line: 16,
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
        line: 17,
        tokens: [
          { text: "    filter.$or = [{ title: regex }, { cast: regex }];", tone: "plain" },
        ],
      },
      {
        line: 18,
        tokens: [{ text: "  }", tone: "plain" }],
      },
      {
        line: 19,
        tokens: [
          { text: "  if ", tone: "kw" },
          { text: "(genre) filter.genres = genre;", tone: "plain" },
        ],
      },
      {
        line: 20,
        tokens: [
          { text: "  if ", tone: "kw" },
          { text: "(minYear || maxYear) {", tone: "plain" },
        ],
      },
      {
        line: 21,
        tokens: [{ text: "    filter.releaseYear = {};", tone: "plain" }],
      },
      {
        line: 22,
        tokens: [
          { text: "    if ", tone: "kw" },
          { text: "(minYear) filter.releaseYear.$gte = ", tone: "plain" },
          { text: "Number", tone: "fn" },
          { text: "(minYear);", tone: "plain" },
        ],
      },
      {
        line: 23,
        tokens: [
          { text: "    if ", tone: "kw" },
          { text: "(maxYear) filter.releaseYear.$lte = ", tone: "plain" },
          { text: "Number", tone: "fn" },
          { text: "(maxYear);", tone: "plain" },
        ],
      },
      {
        line: 24,
        tokens: [{ text: "  }", tone: "plain" }],
      },
      {
        line: 25,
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
        line: 26,
        tokens: [
          { text: "  return ", tone: "kw" },
          { text: "res.status(", tone: "plain" },
          { text: "200", tone: "num" },
          { text: ").json({ movies });", tone: "plain" },
        ],
      },
      {
        line: 27,
        tokens: [{ text: "}", tone: "plain" }],
      },
    ],
  },
  "Movie.js": {
    path: "backend/models/Movie.js",
    lines: [
      {
        line: 1,
        tokens: [
          { text: "import ", tone: "kw" },
          { text: "mongoose ", tone: "plain" },
          { text: "from ", tone: "kw" },
          { text: "'mongoose'", tone: "str" },
          { text: ";", tone: "plain" },
        ],
      },
      { line: 2, tokens: [{ text: "", tone: "plain" }] },
      {
        line: 3,
        tokens: [
          { text: "const ", tone: "kw" },
          { text: "movieSchema = ", tone: "plain" },
          { text: "new ", tone: "kw" },
          { text: "mongoose.Schema({", tone: "fn" },
        ],
      },
      {
        line: 4,
        tokens: [
          { text: "  title: { type: String, required: ", tone: "plain" },
          { text: "true", tone: "num" },
          { text: " },", tone: "plain" },
        ],
      },
      { line: 5, tokens: [{ text: "  cast: [String],", tone: "plain" }] },
      { line: 6, tokens: [{ text: "  genres: [String],", tone: "plain" }] },
      {
        line: 7,
        tokens: [
          { text: "  releaseYear: { type: Number, required: ", tone: "plain" },
          { text: "true", tone: "num" },
          { text: " },", tone: "plain" },
        ],
      },
      { line: 8, tokens: [{ text: "  rating: Number,", tone: "plain" }] },
      {
        line: 9,
        tokens: [
          { text: "  reviews: [{ reviewerName: String, rating: Number }]", tone: "plain" },
        ],
      },
      { line: 10, tokens: [{ text: "});", tone: "plain" }] },
      { line: 11, tokens: [{ text: "", tone: "plain" }] },
      {
        line: 12,
        tokens: [
          { text: "export const ", tone: "kw" },
          { text: "Movie = mongoose.", tone: "plain" },
          { text: "model", tone: "fn" },
          { text: "(", tone: "plain" },
          { text: "'Movie'", tone: "str" },
          { text: ", movieSchema);", tone: "plain" },
        ],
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
        line: 2,
        tokens: [
          { text: "import ", tone: "kw" },
          { text: "{ listMovies, searchMovies, createMovie }", tone: "plain" },
        ],
      },
      {
        line: 3,
        tokens: [
          { text: "  from ", tone: "kw" },
          { text: "'../controllers/movieController.js'", tone: "str" },
          { text: ";", tone: "plain" },
        ],
      },
      { line: 4, tokens: [{ text: "", tone: "plain" }] },
      {
        line: 5,
        tokens: [
          { text: "const ", tone: "kw" },
          { text: "router = ", tone: "plain" },
          { text: "Router", tone: "fn" },
          { text: "();", tone: "plain" },
        ],
      },
      {
        line: 6,
        tokens: [
          { text: "router.", tone: "plain" },
          { text: "get", tone: "fn" },
          { text: "(", tone: "plain" },
          { text: "'/movies'", tone: "str" },
          { text: ", listMovies);", tone: "plain" },
        ],
      },
      {
        line: 7,
        tokens: [
          { text: "router.", tone: "plain" },
          { text: "get", tone: "fn" },
          { text: "(", tone: "plain" },
          { text: "'/movies/search'", tone: "str" },
          { text: ", searchMovies);", tone: "plain" },
        ],
      },
      {
        line: 8,
        tokens: [
          { text: "router.", tone: "plain" },
          { text: "post", tone: "fn" },
          { text: "(", tone: "plain" },
          { text: "'/movies'", tone: "str" },
          { text: ", createMovie);", tone: "plain" },
        ],
      },
      {
        line: 9,
        tokens: [
          { text: "export default ", tone: "kw" },
          { text: "router;", tone: "plain" },
        ],
      },
    ],
  },
  "app.js": {
    path: "backend/app.js",
    lines: [
      {
        line: 1,
        tokens: [
          { text: "import ", tone: "kw" },
          { text: "express ", tone: "plain" },
          { text: "from ", tone: "kw" },
          { text: "'express'", tone: "str" },
          { text: ";", tone: "plain" },
        ],
      },
      {
        line: 2,
        tokens: [
          { text: "import ", tone: "kw" },
          { text: "movieRoutes ", tone: "plain" },
          { text: "from ", tone: "kw" },
          { text: "'./routes/movieRoutes.js'", tone: "str" },
          { text: ";", tone: "plain" },
        ],
      },
      { line: 3, tokens: [{ text: "", tone: "plain" }] },
      {
        line: 4,
        tokens: [
          { text: "export function ", tone: "kw" },
          { text: "createApp", tone: "fn" },
          { text: "() {", tone: "plain" },
        ],
      },
      {
        line: 5,
        tokens: [
          { text: "  const ", tone: "kw" },
          { text: "app = ", tone: "plain" },
          { text: "express", tone: "fn" },
          { text: "();", tone: "plain" },
        ],
      },
      { line: 6, tokens: [{ text: "  app.use(express.json());", tone: "plain" }] },
      {
        line: 7,
        tokens: [
          { text: "  app.use(", tone: "plain" },
          { text: "'/api'", tone: "str" },
          { text: ", movieRoutes);", tone: "plain" },
        ],
      },
      {
        line: 8,
        tokens: [
          { text: "  return ", tone: "kw" },
          { text: "app;", tone: "plain" },
        ],
      },
      { line: 9, tokens: [{ text: "}", tone: "plain" }] },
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
        line: 54,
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
        line: 55,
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
        line: 56,
        tokens: [
          { text: "    expect(res.status).toBe(", tone: "plain" },
          { text: "200", tone: "num" },
          { text: ");", tone: "plain" },
        ],
      },
      {
        line: 57,
        tokens: [{ text: "  });", tone: "plain" }],
      },
      {
        line: 58,
        tokens: [{ text: "});", tone: "plain" }],
      },
    ],
  },
  "frontend/index.html": {
    path: "frontend/index.html (locked)",
    lines: [
      { line: 1, tokens: [{ text: "<!doctype html>", tone: "kw" }] },
      { line: 2, tokens: [{ text: '<html lang="en">', tone: "plain" }] },
      { line: 3, tokens: [{ text: "  <head>", tone: "plain" }] },
      {
        line: 4,
        tokens: [
          { text: "    <title>", tone: "plain" },
          { text: "MovieDB — Live Candidate Preview", tone: "str" },
          { text: "</title>", tone: "plain" },
        ],
      },
      { line: 5, tokens: [{ text: "  </head>", tone: "plain" }] },
      { line: 6, tokens: [{ text: "  <body>", tone: "plain" }] },
      { line: 7, tokens: [{ text: '    <div id="movie-grid"></div>', tone: "plain" }] },
      { line: 8, tokens: [{ text: '    <script src="./app.js"></script>', tone: "plain" }] },
      { line: 9, tokens: [{ text: "  </body>", tone: "plain" }] },
      { line: 10, tokens: [{ text: "</html>", tone: "plain" }] },
    ],
  },
  "frontend/app.js": {
    path: "frontend/app.js (locked)",
    lines: [
      {
        line: 1,
        tokens: [
          { text: "const ", tone: "kw" },
          { text: 'GENRES = ["Drama", "Mystery", "Sci-Fi", "Thriller"];', tone: "plain" },
        ],
      },
      { line: 2, tokens: [{ text: "", tone: "plain" }] },
      {
        line: 3,
        tokens: [
          { text: "async function ", tone: "kw" },
          { text: "fetchMovies", tone: "fn" },
          { text: "(params) {", tone: "plain" },
        ],
      },
      {
        line: 4,
        tokens: [
          { text: "  const ", tone: "kw" },
          { text: "res = ", tone: "plain" },
          { text: "await ", tone: "kw" },
          { text: "fetch", tone: "fn" },
          { text: "(`/api/movies/search?${params}`);", tone: "str" },
        ],
      },
      {
        line: 5,
        tokens: [
          { text: "  return ", tone: "kw" },
          { text: "res.", tone: "plain" },
          { text: "json", tone: "fn" },
          { text: "();", tone: "plain" },
        ],
      },
      { line: 6, tokens: [{ text: "}", tone: "plain" }] },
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
      <div className="overflow-hidden rounded-xl border border-[#242830] bg-[#0e1014] shadow-[0_24px_64px_-24px_rgba(0,0,0,0.9)]">
        {/* macOS Window Bar */}
        <div className="flex items-center justify-between border-b border-[#1d2027] bg-[#14171c] px-4 py-2.5">
          <div className="flex w-[124px] shrink-0 items-center gap-2">
            <span className="h-3 w-3 rounded-full bg-[#ff5f56]" />
            <span className="h-3 w-3 rounded-full bg-[#ffbd2e]" />
            <span className="h-3 w-3 rounded-full bg-[#27c93f]" />
          </div>

          <div className="min-w-0 flex-1 truncate px-3 text-center font-mono text-[11px] text-zinc-400">
            {activeSnippet.path}
          </div>

          <div className="flex w-[124px] shrink-0 items-center justify-end">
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
        <div className="grid grid-cols-1 lg:h-[420px] lg:grid-cols-[235px_minmax(0,1fr)_370px]">
          {/* Pane 1: Repo Structure */}
          <div className="min-h-0 min-w-0 overflow-y-auto border-b border-[#1d2027] bg-[#0a0c10] p-3.5 lg:border-b-0 lg:border-r">
            <div className="mb-2 flex items-center justify-between px-1.5">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                Repo Structure
              </span>
              <span className="font-mono text-[10px] text-zinc-600">Express</span>
            </div>

            <div className="space-y-0.5 font-mono text-[11.5px]">
              {REPO_TREE.map((node) => {
                const isSelected = node.fileId !== undefined && node.fileId === selectedFile;
                const indentPx = node.depth * 10;

                if (node.kind === "folder") {
                  return (
                    <div
                      key={node.id}
                      style={{ paddingLeft: `${6 + indentPx}px` }}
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

                if (!node.fileId) {
                  return (
                    <div
                      key={node.id}
                      style={{ paddingLeft: `${6 + indentPx}px` }}
                      className="flex items-center justify-between rounded py-0.5 pr-1.5 text-zinc-500"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-zinc-600" />
                        <span className="truncate">{node.label}</span>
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
                    style={{ paddingLeft: `${6 + indentPx}px` }}
                    className={`flex w-full items-center justify-between rounded py-0.5 pr-1.5 text-left transition ${isSelected
                      ? "bg-emerald-500/12 text-emerald-300"
                      : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                      }`}
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <FileCode2
                        className={`h-3.5 w-3.5 shrink-0 ${isSelected ? "text-emerald-400" : "text-zinc-500"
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
          <div className="flex h-[280px] min-h-0 min-w-0 flex-col justify-between overflow-hidden border-b border-[#1d2027] bg-[#0d1015] p-4 lg:h-full lg:border-b-0 lg:border-r">
            <div className="min-h-0 flex-1 overflow-auto">
              <div className="mb-2.5 flex items-center justify-between font-mono text-[10.5px] text-zinc-500">
                <span className="truncate pr-2">{selectedFile}</span>
                <span className="shrink-0 text-emerald-400/80">
                  {selectedFile === "movie.test.js" ||
                  selectedFile === "package.json" ||
                  selectedFile.startsWith("frontend/")
                    ? "locked"
                    : "auto-saved · 1.2s"}
                </span>
              </div>

              <div className="space-y-0.5 font-mono text-[11.5px] leading-[1.6]">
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

            <div className="mt-3 flex shrink-0 items-center justify-between border-t border-[#191d24] pt-2.5 font-mono text-[10px] text-zinc-500">
              <span>UTF-8 · JavaScript ESM</span>
              <span>MongoDB 7 Sandbox</span>
            </div>
          </div>

          {/* Pane 3: Animated Test Running Lines */}
          <div className="flex min-h-0 min-w-0 flex-col justify-between bg-[#0b0d11] p-4">
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-zinc-400">
                    Test Results
                  </span>
                  <span className="rounded border border-[#20242c] bg-[#12151b] px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                    $ vitest run
                  </span>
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
              <div className="mb-3 h-1 w-full overflow-hidden rounded-full bg-[#171a21]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-all duration-500"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>

              {/* Animated test rows */}
              <div className="space-y-2">
                {TEST_CASES.map((test, idx) => {
                  const isPassed = allPassed || idx < step;
                  const isRunning = !allPassed && idx === step;

                  return (
                    <div
                      key={test.name}
                      className={`relative flex items-center justify-between overflow-hidden rounded-lg border px-3 py-2 text-xs transition-all duration-300 ${isPassed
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
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400">
                            <Check className="h-2.5 w-2.5" strokeWidth={3} />
                          </span>
                        ) : isRunning ? (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-400" />
                        ) : (
                          <span className="h-4 w-4 shrink-0 rounded-full border border-zinc-700" />
                        )}
                        <span className="truncate font-medium">{test.name}</span>
                      </div>

                      <span
                        className={`relative ml-2 shrink-0 font-mono text-[11px] ${isPassed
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
              className={`mt-3 flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-all duration-300 ${allPassed
                ? "border-emerald-500/45 bg-emerald-500/[0.11] text-emerald-300 shadow-[0_0_22px_-10px_rgba(16,185,129,0.5)]"
                : "border-[#1b1f27] bg-[#0f1217] text-zinc-500"
                }`}
            >
              {allPassed ? (
                <>
                  <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                  <span>All 5 Tests Passed! · Sandbox Verified</span>
                </>
              ) : (
                <span className="font-mono text-[11px]">
                  Executing inside seeded Docker container...
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
