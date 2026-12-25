"use client";

import Editor, { type OnMount } from "@monaco-editor/react";
import { Lock } from "lucide-react";
import { useEffect, useRef } from "react";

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
  };

  useEffect(() => {
    if (!jumpToLine || !editorRef.current) return;
    editorRef.current.revealLineInCenter(jumpToLine.line);
    editorRef.current.setPosition({ lineNumber: jumpToLine.line, column: 1 });
    editorRef.current.focus();
  }, [jumpToLine]);

  return (
    <div className="relative flex h-full w-full flex-col bg-[#07090B]">
      {readOnly && (
        <div className="flex items-center gap-2 border-b border-amber-500/20 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          <span>
            Locked file (<code className="font-mono">{filePath}</code>) — read-only and restored
            from trusted baseline during test runs.
          </span>
        </div>
      )}
      <div className="min-h-0 flex-1">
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
            fontFamily: "var(--font-mono), JetBrains Mono, monospace",
            fontSize: 13.5,
            lineHeight: 21,
            padding: { top: 12 },
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 2,
          }}
        />
      </div>
    </div>
  );
}
