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

interface XTermInternal {
  _core?: {
    _renderService?: {
      _renderer?: {
        value?: unknown;
      };
    };
  };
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

    let disposed = false;
    let initRafId = 0;
    let resizeRafId = 0;
    let term: XTerm | null = null;
    let fit: FitAddon | null = null;
    let disposable: { dispose: () => void } | null = null;
    let resizeObserver: ResizeObserver | null = null;
    const pendingWrites: string[] = [];

    const writePrompt = (target: XTerm) =>
      target.write("\r\n\x1b[32mbuildgrid\x1b[0m:\x1b[36m~/repo\x1b[0m$ ");

    registerApiRef.current?.({
      writeLine: (text: string) => {
        if (disposed) return;
        if (!term || !term.element) {
          pendingWrites.push(text);
          return;
        }
        term.writeln(`\r\n${text}`);
        writePrompt(term);
      },
    });

    const safeFit = () => {
      if (disposed || !term || !fit || !term.element || !el.isConnected) return;
      if (el.clientWidth === 0 || el.clientHeight === 0) return;
      const internal = term as unknown as XTermInternal;
      if (!internal._core?._renderService?._renderer?.value) return;
      try {
        fit.fit();
      } catch {
        // Ignore transient layout measurements during panel transitions
      }
    };

    // Defer xterm mount by one animation frame so React StrictMode's immediate
    // mount->unmount cleanup cancels cleanly before xterm creates async renderer timers.
    initRafId = requestAnimationFrame(() => {
      if (disposed || !el.isConnected) return;

      const instance = new XTerm({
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

      const fitAddon = new FitAddon();
      instance.loadAddon(fitAddon);
      instance.open(el);

      term = instance;
      fit = fitAddon;

      instance.writeln("\x1b[90mType 'help', 'ls', 'cat <path>', 'npm test', or 'clear'.\x1b[0m");
      writePrompt(instance);

      if (pendingWrites.length > 0) {
        for (const line of pendingWrites.splice(0, pendingWrites.length)) {
          instance.writeln(`\r\n${line}`);
        }
        writePrompt(instance);
      }

      safeFit();
      void document.fonts?.ready.then(() => {
        if (!disposed) safeFit();
      });

      let buffer = "";
      let busy = false;
      const history: string[] = [];
      let historyIdx = 0;

      const replaceInput = (next: string) => {
        while (buffer.length > 0) {
          instance.write("\b \b");
          buffer = buffer.slice(0, -1);
        }
        buffer = next;
        if (next) instance.write(next);
      };

      disposable = instance.onData((data) => {
        if (busy || disposed) return;

        // Ctrl+C cancels current input line
        if (data === "\u0003") {
          buffer = "";
          instance.write("^C");
          writePrompt(instance);
          return;
        }

        // Ctrl+L clears terminal screen
        if (data === "\u000c") {
          instance.clear();
          writePrompt(instance);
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
          instance.write("\r\n");

          if (cmd === "clear") {
            history.push(cmd);
            historyIdx = history.length;
            instance.clear();
            writePrompt(instance);
            return;
          }

          if (cmd.length === 0) {
            writePrompt(instance);
            return;
          }

          history.push(cmd);
          historyIdx = history.length;
          busy = true;

          void Promise.resolve(
            onCommandRef.current(cmd, (out) => {
              if (!out || disposed) return;
              for (const line of out.split("\n")) {
                instance.writeln(line);
              }
            })
          )
            .catch((err) => {
              if (!disposed) {
                instance.writeln(
                  `\x1b[31m${err instanceof Error ? err.message : "Command failed"}\x1b[0m`
                );
              }
            })
            .finally(() => {
              busy = false;
              if (!disposed) writePrompt(instance);
            });
        } else if (data === "\u007F" || data === "\b") {
          if (buffer.length > 0) {
            buffer = buffer.slice(0, -1);
            instance.write("\b \b");
          }
        } else if (data >= " ") {
          buffer += data;
          instance.write(data);
        }
      });

      resizeObserver = new ResizeObserver(() => {
        if (disposed) return;
        cancelAnimationFrame(resizeRafId);
        resizeRafId = requestAnimationFrame(safeFit);
      });
      resizeObserver.observe(el);
    });

    return () => {
      disposed = true;
      cancelAnimationFrame(initRafId);
      cancelAnimationFrame(resizeRafId);
      resizeObserver?.disconnect();
      disposable?.dispose();
      term?.dispose();
      term = null;
      fit = null;
    };
  }, []);

  return <div ref={hostRef} className="h-full w-full overflow-hidden bg-[#09090b] px-2.5 py-1.5" />;
}
