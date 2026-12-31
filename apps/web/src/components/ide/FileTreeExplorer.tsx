"use client";

import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  Lock,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export interface FileTreeItem {
  path: string;
  locked?: boolean;
  isModified?: boolean;
  isCustom?: boolean;
}

interface FolderNode {
  kind: "folder";
  name: string;
  fullPath: string;
  children: TreeNode[];
  allLocked: boolean;
}

interface LeafNode {
  kind: "file";
  name: string;
  fullPath: string;
  item: FileTreeItem;
}

type TreeNode = FolderNode | LeafNode;

interface MutableFolder {
  name: string;
  fullPath: string;
  folders: Map<string, MutableFolder>;
  files: LeafNode[];
}

function finalizeFolder(dir: MutableFolder): FolderNode {
  const folderChildren = Array.from(dir.folders.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(finalizeFolder);
  const fileChildren = [...dir.files].sort((a, b) => a.name.localeCompare(b.name));
  const children: TreeNode[] = [...folderChildren, ...fileChildren];
  const allLocked =
    children.length > 0 &&
    children.every((child) =>
      child.kind === "folder" ? child.allLocked : Boolean(child.item.locked)
    );

  return {
    kind: "folder",
    name: dir.name,
    fullPath: dir.fullPath,
    children,
    allLocked,
  };
}

function buildFileTree(items: FileTreeItem[]): TreeNode[] {
  const root: MutableFolder = {
    name: "",
    fullPath: "",
    folders: new Map(),
    files: [],
  };

  for (const item of items) {
    const parts = item.path.split("/").filter(Boolean);
    if (parts.length === 0) continue;

    let cursor = root;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const segment = parts[i]!;
      const nextPath = cursor.fullPath ? `${cursor.fullPath}/${segment}` : segment;
      let existing = cursor.folders.get(segment);
      if (!existing) {
        existing = {
          name: segment,
          fullPath: nextPath,
          folders: new Map(),
          files: [],
        };
        cursor.folders.set(segment, existing);
      }
      cursor = existing;
    }

    const fileName = parts[parts.length - 1]!;
    cursor.files.push({
      kind: "file",
      name: fileName,
      fullPath: item.path,
      item,
    });
  }

  return finalizeFolder(root).children;
}

function collectAncestorFolders(filePath: string): string[] {
  const parts = filePath.split("/").filter(Boolean);
  const ancestors: string[] = [];
  for (let i = 0; i < parts.length - 1; i += 1) {
    ancestors.push(parts.slice(0, i + 1).join("/"));
  }
  return ancestors;
}

interface FileTreeExplorerProps {
  rootLabel: string;
  files: FileTreeItem[];
  activePath: string;
  onSelectFile: (filePath: string) => void;
  onDeleteCustomFile?: (filePath: string) => void;
}

export function FileTreeExplorer({
  rootLabel,
  files,
  activePath,
  onSelectFile,
  onDeleteCustomFile,
}: FileTreeExplorerProps) {
  const tree = useMemo(() => buildFileTree(files), [files]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [rootCollapsed, setRootCollapsed] = useState(false);

  // Reveal ancestor folders automatically when activePath changes
  useEffect(() => {
    if (!activePath) return;
    const ancestors = collectAncestorFolders(activePath);
    if (ancestors.length === 0) return;
    setCollapsed((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const dir of ancestors) {
        if (next.has(dir)) {
          next.delete(dir);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activePath]);

  function toggleFolder(folderPath: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) {
        next.delete(folderPath);
      } else {
        next.add(folderPath);
      }
      return next;
    });
  }

  function renderNodes(nodes: TreeNode[], depth: number) {
    return nodes.map((node) => {
      const indentPx = 10 + depth * 12;

      if (node.kind === "folder") {
        const isOpen = !collapsed.has(node.fullPath);
        return (
          <div key={node.fullPath}>
            <button
              type="button"
              onClick={() => toggleFolder(node.fullPath)}
              title={node.fullPath}
              style={{ paddingLeft: `${indentPx}px` }}
              className="flex w-full items-center justify-between rounded py-1 pr-2 text-left text-zinc-300 transition hover:bg-[#16181d] hover:text-zinc-100"
            >
              <span className="flex min-w-0 items-center gap-1 truncate">
                {isOpen ? (
                  <ChevronDown className="h-3 w-3 shrink-0 text-zinc-500" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0 text-zinc-500" />
                )}
                {isOpen ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-emerald-400/80" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-emerald-400/70" />
                )}
                <span className="truncate font-medium">{node.name}</span>
              </span>
              {node.allLocked ? <Lock className="h-3 w-3 shrink-0 text-zinc-600" /> : null}
            </button>
            {isOpen ? <div>{renderNodes(node.children, depth + 1)}</div> : null}
          </div>
        );
      }

      const f = node.item;
      const selected = f.path === activePath;
      const isDoc = node.name.toLowerCase().endsWith(".md");

      return (
        <div
          key={f.path}
          style={{ paddingLeft: `${indentPx + 14}px` }}
          className={`group flex items-center justify-between rounded py-1 pr-2 transition ${
            selected
              ? "bg-[#16181d] text-emerald-300"
              : "text-zinc-400 hover:bg-[#16181d]/60 hover:text-zinc-200"
          }`}
        >
          <button
            type="button"
            title={f.path}
            onClick={() => onSelectFile(f.path)}
            className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left"
          >
            {isDoc ? (
              <FileText className="h-3.5 w-3.5 shrink-0 text-sky-400/80" />
            ) : (
              <FileCode2 className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">{node.name}</span>
          </button>

          {f.locked ? (
            <Lock className="h-3 w-3 shrink-0 text-zinc-600" />
          ) : f.isCustom && onDeleteCustomFile ? (
            <button
              type="button"
              onClick={() => onDeleteCustomFile(f.path)}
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
    });
  }

  return (
    <div className="flex-1 overflow-y-auto p-1.5 font-mono text-xs">
      <button
        type="button"
        onClick={() => setRootCollapsed((c) => !c)}
        className="mb-0.5 flex w-full items-center gap-1 rounded px-1.5 py-1 text-left text-[11px] font-medium text-zinc-400 hover:bg-[#16181d]/60 hover:text-zinc-200"
      >
        {rootCollapsed ? (
          <ChevronRight className="h-3 w-3 shrink-0 text-zinc-500" />
        ) : (
          <ChevronDown className="h-3 w-3 shrink-0 text-zinc-500" />
        )}
        {rootCollapsed ? (
          <Folder className="h-3.5 w-3.5 shrink-0 text-emerald-500/80" />
        ) : (
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-emerald-500/80" />
        )}
        <span className="truncate">{rootLabel}</span>
      </button>
      {!rootCollapsed ? renderNodes(tree, 1) : null}
    </div>
  );
}
