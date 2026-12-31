"use client";

import Editor, { type OnMount } from "@monaco-editor/react";
import { Code2, Eye, FileText, Lock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MarkdownViewer } from "./MarkdownViewer";

interface CodeEditorProps {
  filePath: string;
  value: string;
  readOnly: boolean;
  jumpToLine?: { line: number; seq: number } | null;
  onChange: (nextValue: string) => void;
  onSaveShortcut?: () => void;
}

function detectLanguage(filePath: string): string {
  if (filePath.endsWith(".ts") || filePath.endsWith(".tsx")) return "typescript";
  if (filePath.endsWith(".js") || filePath.endsWith(".jsx") || filePath.endsWith(".mjs")) {
    return "javascript";
  }
  if (filePath.endsWith(".json")) return "json";
  if (filePath.endsWith(".md")) return "markdown";
  return "plaintext";
}

export function CodeEditor({
  filePath,
  value,
  readOnly,
  jumpToLine,
  onChange,
  onSaveShortcut,
}: CodeEditorProps) {
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const pendingJumpRef = useRef<{ line: number; seq: number } | null>(null);
  const isMarkdown = /\.(md|mdx)$/i.test(filePath);
  const [mdMode, setMdMode] = useState<"preview" | "source">("preview");

  useEffect(() => {
    setMdMode("preview");
  }, [filePath]);

  useEffect(() => {
    if (isMarkdown && mdMode === "preview") {
      editorRef.current = null;
    }
  }, [isMarkdown, mdMode]);

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;

    monaco.editor.defineTheme("buildgrid-obsidian", {
      base: "vs-dark",
      inherit: true,
      rules: [
        { token: "comment", foreground: "5C7066", fontStyle: "italic" },
        { token: "keyword", foreground: "34D399" },
        { token: "string", foreground: "A7F3D0" },
        { token: "number", foreground: "FBBF24" },
        { token: "type", foreground: "6EE7B7" },
      ],
      colors: {
        "editor.background": "#07090B",
        "editor.foreground": "#E5E7EB",
        "editor.lineHighlightBackground": "#0D1411",
        "editorLineNumber.foreground": "#42544B",
        "editorLineNumber.activeForeground": "#10B981",
        "editorCursor.foreground": "#10B981",
        "editor.selectionBackground": "#10B98133",
        "editorGutter.background": "#07090B",
      },
    });
    monaco.editor.setTheme("buildgrid-obsidian");

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      onSaveShortcut?.();
    });

    if (pendingJumpRef.current) {
      const targetLine = pendingJumpRef.current.line;
      pendingJumpRef.current = null;
      editor.revealLineInCenter(targetLine);
      editor.setPosition({ lineNumber: targetLine, column: 1 });
      editor.focus();
    }
  };

  useEffect(() => {
    if (!jumpToLine) return;
    if (isMarkdown && mdMode === "preview") {
      pendingJumpRef.current = jumpToLine;
      setMdMode("source");
      return;
    }
    if (!editorRef.current) {
      pendingJumpRef.current = jumpToLine;
      return;
    }
    editorRef.current.revealLineInCenter(jumpToLine.line);
    editorRef.current.setPosition({ lineNumber: jumpToLine.line, column: 1 });
    editorRef.current.focus();
  }, [isMarkdown, jumpToLine, mdMode]);

  return (
    <div className="relative flex h-full w-full flex-col bg-[#07090B]">
      {(readOnly || isMarkdown) && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5 text-xs ${
            readOnly
              ? "border-amber-500/20 bg-amber-500/10 text-amber-300"
              : "border-[#202328] bg-[#101114] text-zinc-400"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            {readOnly ? (
              <>
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  Locked file (<code className="font-mono">{filePath}</code>) — read-only and
                  restored from trusted baseline during test runs.
                </span>
              </>
            ) : (
              <>
                <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span className="truncate font-mono">{filePath}</span>
              </>
            )}
          </div>

          {isMarkdown && (
            <div className="inline-flex shrink-0 items-center rounded border border-[#202328] bg-[#09090b] p-0.5 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => setMdMode("preview")}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${
                  mdMode === "preview"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Eye className="h-3 w-3" />
                Rendered
              </button>
              <button
                type="button"
                onClick={() => setMdMode("source")}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${
                  mdMode === "source"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Code2 className="h-3 w-3" />
                Source
              </button>
            </div>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {isMarkdown && mdMode === "preview" ? (
          <MarkdownViewer content={value} />
        ) : (
          <Editor
            height="100%"
            path={filePath}
            language={detectLanguage(filePath)}
            value={value}
            theme="buildgrid-obsidian"
            onMount={handleMount}
            onChange={(val) => {
              if (!readOnly && typeof val === "string") onChange(val);
            }}
            options={{
              readOnly,
              minimap: { enabled: false },
              fontFamily:
                "'Cascadia Mono', 'Consolas', 'SFMono-Regular', Menlo, Monaco, 'Liberation Mono', 'Courier New', monospace",
              fontLigatures: false,
              fontSize: 13.5,
              lineHeight: 21,
              padding: { top: 12 },
              scrollBeyondLastLine: false,
              automaticLayout: true,
              tabSize: 2,
            }}
          />
        )}
      </div>
    </div>
  );
}
