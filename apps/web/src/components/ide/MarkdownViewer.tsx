"use client";

import { Check, Copy } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";

interface MarkdownViewerProps {
  content: string;
  variant?: "document" | "compact";
}

type BlockNode =
  | { type: "heading"; level: number; text: string }
  | { type: "hr" }
  | { type: "code"; lang: string; code: string }
  | { type: "blockquote"; lines: string[] }
  | { type: "table"; headers: string[]; alignments: Array<"left" | "center" | "right">; rows: string[][] }
  | { type: "list"; ordered: boolean; items: ListItem[] }
  | { type: "paragraph"; text: string };

interface ListItem {
  text: string;
  children: Array<{ ordered: boolean; items: ListItem[] }>;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (trimmed[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): Array<"left" | "center" | "right"> | null {
  if (!line.includes("|") && !line.includes("-")) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const alignments: Array<"left" | "center" | "right"> = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    if (cell.startsWith(":") && cell.endsWith(":")) alignments.push("center");
    else if (cell.endsWith(":")) alignments.push("right");
    else alignments.push("left");
  }
  return alignments;
}

function parseListBlock(
  lines: string[],
  startIndex: number,
  baseIndent: number
): { node: { ordered: boolean; items: ListItem[] }; nextIndex: number } {
  const firstMatch = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(lines[startIndex] ?? "");
  const ordered = Boolean(firstMatch && /^\d+\./.test(firstMatch[2] ?? ""));
  const items: ListItem[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (!line.trim()) break;

    const match = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (!match) {
      // Continuation line for the previous item if indented deeper
      const indent = /^(\s*)/.exec(line)?.[1]?.length ?? 0;
      if (items.length > 0 && indent > baseIndent) {
        items[items.length - 1]!.text += ` ${line.trim()}`;
        i += 1;
        continue;
      }
      break;
    }

    const indent = match[1]!.length;
    const itemOrdered = /^\d+\./.test(match[2]!);
    if (indent < baseIndent) break;
    if (indent > baseIndent) {
      if (items.length === 0) break;
      const sub = parseListBlock(lines, i, indent);
      items[items.length - 1]!.children.push(sub.node);
      i = sub.nextIndex;
      continue;
    }
    if (itemOrdered !== ordered) break;

    items.push({ text: match[3]!, children: [] });
    i += 1;
  }

  return { node: { ordered, items }, nextIndex: i };
}

function parseBlocks(markdown: string): BlockNode[] {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^```([^\s`]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", lang, code: codeLines.join("\n") });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1]!.length,
        text: headingMatch[2]!.replace(/\s+#+\s*$/, "").trim(),
      });
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[i] ?? "").trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "blockquote", lines: quoteLines });
      continue;
    }

    // GFM Table
    if (trimmed.includes("|") && i + 1 < lines.length) {
      const alignments = parseTableSeparator(lines[i + 1] ?? "");
      if (alignments) {
        const headers = splitTableRow(line);
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length) {
          const rowLine = lines[i] ?? "";
          if (!rowLine.trim() || !rowLine.includes("|")) break;
          rows.push(splitTableRow(rowLine));
          i += 1;
        }
        blocks.push({ type: "table", headers, alignments, rows });
        continue;
      }
    }

    // Ordered / Unordered List
    const listStartMatch = /^(\s*)([-*+]|\d+\.)\s+/.exec(line);
    if (listStartMatch) {
      const parsed = parseListBlock(lines, i, listStartMatch[1]!.length);
      blocks.push({ type: "list", ordered: parsed.node.ordered, items: parsed.node.items });
      i = parsed.nextIndex;
      continue;
    }

    // Paragraph (stop when another block construct begins)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i] ?? "";
      const curTrimmed = cur.trim();
      if (!curTrimmed) break;
      if (
        curTrimmed.startsWith("```") ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(curTrimmed) ||
        /^#{1,6}\s+/.test(curTrimmed) ||
        curTrimmed.startsWith(">") ||
        /^(\s*)([-*+]|\d+\.)\s+/.test(cur) ||
        (curTrimmed.includes("|") && i + 1 < lines.length && parseTableSeparator(lines[i + 1] ?? ""))
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: paraLines.join("\n") });
  }

  return blocks;
}

function isSafeHref(rawHref: string): boolean {
  const lower = rawHref.trim().toLowerCase();
  return (
    lower.startsWith("https://") ||
    lower.startsWith("http://") ||
    lower.startsWith("#") ||
    lower.startsWith("/")
  );
}

function renderInline(text: string, keyPrefix = "in"): ReactNode[] {
  const out: ReactNode[] = [];
  // Matches: `code`, [label](href), **bold**, __bold__, ~~strike~~, *italic*
  const tokenRegex =
    /(`[^`]+`)|(\[[^\]]+\]\([^)]+\))|(\*\*[^*]+\*\*)|(__[^_]+__)|(~~[^~]+~~)|(\*[^*\s][^*]*?\*)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let partIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push(text.slice(lastIndex, match.index));
    }

    const token = match[0]!;
    const key = `${keyPrefix}-${partIdx++}`;

    if (match[1]) {
      out.push(
        <code
          key={key}
          className="break-words rounded border border-emerald-500/20 bg-[#111815] px-1.5 py-0.5 font-mono text-[0.9em] text-emerald-300"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (match[2]) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch && isSafeHref(linkMatch[2]!)) {
        out.push(
          <a
            key={key}
            href={linkMatch[2]}
            target={linkMatch[2]!.startsWith("#") ? undefined : "_blank"}
            rel="noopener noreferrer"
            className="font-medium text-emerald-400 underline decoration-emerald-500/40 underline-offset-2 transition hover:text-emerald-300"
          >
            {renderInline(linkMatch[1]!, `${key}-a`)}
          </a>
        );
      } else {
        out.push(token);
      }
    } else if (match[3] || match[4]) {
      out.push(
        <strong key={key} className="font-semibold text-zinc-100">
          {renderInline(token.slice(2, -2), `${key}-b`)}
        </strong>
      );
    } else if (match[5]) {
      out.push(
        <del key={key} className="text-zinc-500 line-through">
          {renderInline(token.slice(2, -2), `${key}-s`)}
        </del>
      );
    } else if (match[6]) {
      out.push(
        <em key={key} className="italic text-zinc-200">
          {renderInline(token.slice(1, -1), `${key}-i`)}
        </em>
      );
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    out.push(text.slice(lastIndex));
  }

  return out;
}

function renderParagraphLines(text: string, keyPrefix: string): ReactNode {
  const lines = text.split("\n");
  return lines.map((ln, idx) => {
    const hardBreak = ln.endsWith("  ");
    const clean = hardBreak ? ln.slice(0, -2) : ln;
    return (
      <Fragment key={`${keyPrefix}-l-${idx}`}>
        {renderInline(clean, `${keyPrefix}-${idx}`)}
        {idx < lines.length - 1 ? hardBreak ? <br /> : " " : null}
      </Fragment>
    );
  });
}

function CodeBlock({
  lang,
  code,
  compact = false,
}: {
  lang: string;
  code: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const isBoxTree = /[│├└─┌┐┘┬┴┼]/.test(code);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  }

  return (
    <div
      className={`${
        compact ? "my-2" : "my-4"
      } overflow-hidden rounded-lg border border-[#202328] bg-[#0B0E11]`}
    >
      <div className="flex items-center justify-between border-b border-[#202328] bg-[#101418] px-3 py-1">
        <span className="font-mono text-[10.5px] uppercase tracking-wider text-zinc-400">
          {lang || "text"}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-400 transition hover:bg-[#191F24] hover:text-zinc-200"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre
        style={{
          fontFamily:
            "'Cascadia Mono', 'Consolas', 'SFMono-Regular', Menlo, Monaco, 'Liberation Mono', 'Courier New', monospace",
          fontSize: compact ? "11.5px" : "13px",
          lineHeight: isBoxTree ? 1.15 : compact ? 1.45 : 1.55,
          fontVariantLigatures: "none",
          fontFeatureSettings: '"liga" 0, "calt" 0',
        }}
        className={`overflow-x-auto ${compact ? "p-2.5" : "p-3.5"} text-zinc-200`}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderListNode(
  node: { ordered: boolean; items: ListItem[] },
  keyPrefix: string,
  nested = false,
  compact = false
): ReactNode {
  const Tag = node.ordered ? "ol" : "ul";
  const spacing = nested ? "mt-1" : compact ? "my-1.5" : "my-3";
  const textSize = compact ? "text-xs space-y-1 pl-4" : "text-sm space-y-1.5 pl-5";
  const cls = node.ordered
    ? `${spacing} list-decimal ${compact ? "space-y-1 pl-5 text-xs" : "space-y-1.5 pl-6 text-sm"} leading-relaxed text-zinc-300 marker:font-mono marker:text-emerald-400`
    : `${spacing} list-disc ${textSize} leading-relaxed text-zinc-300 marker:text-emerald-500`;

  return (
    <Tag className={cls}>
      {node.items.map((item, idx) => (
        <li key={`${keyPrefix}-li-${idx}`} className="pl-0.5 break-words">
          <span>{renderInline(item.text, `${keyPrefix}-t-${idx}`)}</span>
          {item.children.map((child, cIdx) => (
            <Fragment key={`${keyPrefix}-sub-${idx}-${cIdx}`}>
              {renderListNode(child, `${keyPrefix}-sub-${idx}-${cIdx}`, true, compact)}
            </Fragment>
          ))}
        </li>
      ))}
    </Tag>
  );
}

export function MarkdownViewer({ content, variant = "document" }: MarkdownViewerProps) {
  const blocks = parseBlocks(content);
  const compact = variant === "compact";

  const articleBody = blocks.map((block, idx) => {
    const key = `blk-${idx}`;
    switch (block.type) {
      case "heading": {
        if (block.level === 1) {
          return (
            <h1
              key={key}
              className={
                compact
                  ? "mb-1.5 mt-2 first:mt-0 border-b border-[#202328] pb-1 text-sm font-semibold text-zinc-100"
                  : "mb-3 border-b border-[#202328] pb-3 text-2xl font-semibold tracking-tight text-zinc-50"
              }
            >
              {renderInline(block.text, key)}
            </h1>
          );
        }
        if (block.level === 2) {
          return (
            <h2
              key={key}
              className={
                compact
                  ? "mb-1.5 mt-2.5 first:mt-0 text-[13px] font-semibold text-zinc-100"
                  : "mb-3 mt-7 border-b border-[#1A1F24] pb-2 text-lg font-semibold tracking-tight text-zinc-100"
              }
            >
              {renderInline(block.text, key)}
            </h2>
          );
        }
        if (block.level === 3) {
          return (
            <h3
              key={key}
              className={
                compact
                  ? "mb-1 mt-2 first:mt-0 text-xs font-semibold text-emerald-300"
                  : "mb-2 mt-5 text-[15px] font-semibold text-emerald-300"
              }
            >
              {renderInline(block.text, key)}
            </h3>
          );
        }
        return (
          <h4
            key={key}
            className={
              compact
                ? "mb-1 mt-1.5 first:mt-0 text-xs font-semibold text-zinc-200"
                : "mb-1.5 mt-4 text-sm font-semibold text-zinc-200"
            }
          >
            {renderInline(block.text, key)}
          </h4>
        );
      }

      case "hr":
        return <hr key={key} className={compact ? "my-2.5 border-[#202328]" : "my-5 border-[#202328]"} />;

      case "code":
        return <CodeBlock key={key} lang={block.lang} code={block.code} compact={compact} />;

      case "blockquote":
        return (
          <blockquote
            key={key}
            className={`${
              compact ? "my-2 px-3 py-1.5 text-xs" : "my-4 px-4 py-2.5 text-sm"
            } rounded-r-md border-l-2 border-emerald-500/70 bg-emerald-500/5 leading-relaxed text-zinc-300`}
          >
            {block.lines.map((ln, lIdx) => (
              <p key={`${key}-q-${lIdx}`} className={lIdx > 0 ? "mt-1" : undefined}>
                {renderInline(ln, `${key}-q-${lIdx}`)}
              </p>
            ))}
          </blockquote>
        );

      case "table":
        return (
          <div
            key={key}
            className={`${
              compact ? "my-2" : "my-4"
            } overflow-x-auto rounded-lg border border-[#202328] bg-[#0B0E11]`}
          >
            <table
              className={`w-full border-collapse text-left ${
                compact ? "text-[11.5px]" : "text-[13px]"
              }`}
            >
              <thead>
                <tr className="border-b border-[#202328] bg-[#101418]">
                  {block.headers.map((header, hIdx) => {
                    const align = block.alignments[hIdx] ?? "left";
                    return (
                      <th
                        key={`${key}-th-${hIdx}`}
                        style={{ textAlign: align }}
                        className={`${
                          compact ? "px-2.5 py-1.5" : "px-3.5 py-2.5"
                        } font-semibold text-zinc-100`}
                      >
                        {renderInline(header, `${key}-th-${hIdx}`)}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A1E23]">
                {block.rows.map((row, rIdx) => (
                  <tr key={`${key}-tr-${rIdx}`} className="transition hover:bg-[#101418]/60">
                    {block.headers.map((_, cIdx) => {
                      const align = block.alignments[cIdx] ?? "left";
                      return (
                        <td
                          key={`${key}-td-${rIdx}-${cIdx}`}
                          style={{ textAlign: align }}
                          className={`${
                            compact ? "px-2.5 py-1.5" : "px-3.5 py-2.5"
                          } align-top leading-relaxed text-zinc-300`}
                        >
                          {renderInline(row[cIdx] ?? "", `${key}-td-${rIdx}-${cIdx}`)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );

      case "list":
        return (
          <Fragment key={key}>{renderListNode(block, key, false, compact)}</Fragment>
        );

      case "paragraph":
        return (
          <p
            key={key}
            className={
              compact
                ? "my-1.5 first:mt-0 last:mb-0 break-words text-xs leading-relaxed text-zinc-300"
                : "my-3 text-sm leading-7 text-zinc-300"
            }
          >
            {renderParagraphLines(block.text, key)}
          </p>
        );
    }
  });

  if (compact) {
    return <div className="space-y-1 text-zinc-300">{articleBody}</div>;
  }

  return (
    <div className="h-full overflow-y-auto bg-[#07090B] px-6 py-6 sm:px-8">
      <article className="mx-auto max-w-4xl pb-12 text-zinc-300">{articleBody}</article>
    </div>
  );
}
