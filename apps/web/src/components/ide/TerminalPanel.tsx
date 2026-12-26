"use client";

import { FitAddon } from "@xterm/addon-fit";
import { Terminal as XTerm } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";

export interface TerminalHandle {
  writeLine: (line: string) => void;
}

interface TerminalPanelProps {
  onCommand: (command: string, write: (text: string) => void) => Promise<void> | void;
  registerApi?: (api: { writeLine: (text: string) => void }) => void;
}

export function TerminalPanel({ onCommand, registerApi }: TerminalPanelProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const onCommandRef = useRef(onCommand);
  const registerApiRef = useRef(registerApi);
  onCommandRef.current = onCommand;
  registerApiRef.current = registerApi;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: "var(--font-mono), JetBrains Mono, monospace",
      fontSize: 12.5,
      lineHeight: 1.45,
      theme: {
        background: "#09090b",
        foreground: "#e4e4e7",
        cursor: "#10b981",
        selectionBackground: "#10b98133",
        green: "#10b981",
        brightGreen: "#34d399",
        yellow: "#f59e0b",
        red: "#ef4444",
        cyan: "#2dd4bf",
      },
    });

    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    try {
      fit.fit();
    } catch {
      // ignore initial layout pass
    }

    const prompt = () => term.write("\r\n\x1b[32mbuildgrid\x1b[0m:\x1b[36m~/repo\x1b[0m$ ");

    term.writeln("\x1b[90mType 'help', 'ls', 'cat <path>', 'npm test', or 'clear'.\x1b[0m");
    prompt();

    registerApiRef.current?.({
      writeLine: (text: string) => {
        term.writeln(`\r\n${text}`);
        prompt();
      },
    });

    let buffer = "";
    let busy = false;
    const history: string[] = [];
    let historyIdx = 0;

    const replaceInput = (next: string) => {
      while (buffer.length > 0) {
        term.write("\b \b");
        buffer = buffer.slice(0, -1);
      }
      buffer = next;
      if (next) term.write(next);
    };

    const disposable = term.onData((data) => {
      if (busy) return;

      // Ctrl+C cancels current input line
      if (data === "\u0003") {
        buffer = "";
        term.write("^C");
        prompt();
        return;
      }

      // Ctrl+L clears terminal screen
      if (data === "\u000c") {
        term.clear();
        prompt();
        return;
      }

      // Arrow Up / Down command history
      if (data === "\x1b[A") {
        if (historyIdx > 0) {
          historyIdx -= 1;
          replaceInput(history[historyIdx] ?? "");
        }
        return;
      }
      if (data === "\x1b[B") {
        if (historyIdx < history.length - 1) {
          historyIdx += 1;
          replaceInput(history[historyIdx] ?? "");
        } else {
          historyIdx = history.length;
          replaceInput("");
        }
        return;
      }

      if (data === "\r") {
        const cmd = buffer.trim();
        buffer = "";
        term.write("\r\n");

        if (cmd === "clear") {
          history.push(cmd);
          historyIdx = history.length;
          term.clear();
          prompt();
          return;
        }

        if (cmd.length === 0) {
          prompt();
          return;
        }

        history.push(cmd);
        historyIdx = history.length;
        busy = true;

        void Promise.resolve(
          onCommandRef.current(cmd, (out) => {
            if (!out) return;
            for (const line of out.split("\n")) {
              term.writeln(line);
            }
          })
        )
          .catch((err) => {
            term.writeln(
              `\x1b[31m${err instanceof Error ? err.message : "Command failed"}\x1b[0m`
            );
          })
          .finally(() => {
            busy = false;
            prompt();
          });
      } else if (data === "\u007F" || data === "\b") {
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
  }, []);

  return <div ref={hostRef} className="h-full w-full overflow-hidden bg-[#09090b] px-2.5 py-1.5" />;
}
