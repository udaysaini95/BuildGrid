"use client";

import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";

export interface TerminalHandle {
  writeLine: (line: string) => void;
}

interface TerminalPanelProps {
  onCommand: (command: string, write: (text: string) => void) => void;
  registerApi?: (api: { writeLine: (text: string) => void }) => void;
}

export function TerminalPanel({ onCommand, registerApi }: TerminalPanelProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const onCommandRef = useRef(onCommand);
  onCommandRef.current = onCommand;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: "var(--font-mono), JetBrains Mono, monospace",
      fontSize: 12.5,
      lineHeight: 1.4,
      theme: {
        background: "#07090B",
        foreground: "#E5E7EB",
        cursor: "#10B981",
        selectionBackground: "#10B98133",
        green: "#10B981",
        brightGreen: "#34D399",
        yellow: "#F59E0B",
        red: "#EF4444",
        cyan: "#2DD4BF",
      },
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();

    const prompt = () => term.write("\r\n\x1b[32mbuildgrid\x1b[0m:\x1b[36m~/repo\x1b[0m$ ");

    term.writeln("\x1b[32mBuildGrid Command-Scoped Terminal\x1b[0m (type \x1b[33mhelp\x1b[0m or \x1b[33mnpm test\x1b[0m)");
    prompt();

    registerApi?.({
      writeLine: (text: string) => {
        term.writeln(`\r\n${text}`);
        prompt();
      },
    });

    let buffer = "";
    const disposable = term.onData((data) => {
      if (data === "\r") {
        const cmd = buffer.trim();
        buffer = "";
        term.write("\r\n");
        if (cmd === "clear") {
          term.clear();
          prompt();
          return;
        }
        if (cmd.length > 0) {
          onCommandRef.current(cmd, (out) => {
            for (const line of out.split("\n")) {
              term.writeln(line);
            }
          });
        }
        prompt();
      } else if (data === "\u007F") {
        if (buffer.length > 0) {
          buffer = buffer.slice(0, -1);
          term.write("\b \b");
        }
      } else if (data >= " ") {
        buffer += data;
        term.write(data);
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        // Ignore transient resize errors
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      disposable.dispose();
      term.dispose();
    };
  }, [registerApi]);

  return <div ref={hostRef} className="h-full w-full overflow-hidden bg-[#07090B] px-2 py-1" />;
}
