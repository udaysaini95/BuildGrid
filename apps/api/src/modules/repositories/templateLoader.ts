import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BuildGridManifest,
  BuildGridManifestSchema,
  type WorkspaceOverlay,
  isPathLocked,
} from "@buildgrid/shared";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = path.resolve(__dirname, "../../../../../");

const IGNORED_DIRS = new Set(["node_modules", ".git", "dist", ".next", "coverage"]);
const IGNORED_FILES = new Set([".env", ".env.local", ".DS_Store"]);

export interface MergedWorkspaceFile {
  path: string;
  content: string;
  locked: boolean;
  isModified: boolean;
  isCustom: boolean;
}

export function resolveTemplatePath(templateDir: string): string {
  if (path.isAbsolute(templateDir)) return templateDir;
  return path.resolve(MONOREPO_ROOT, templateDir);
}

export async function loadTemplateManifest(templateDir: string): Promise<BuildGridManifest> {
  const fullDir = resolveTemplatePath(templateDir);
  const raw = await fs.readFile(path.join(fullDir, "buildgrid.json"), "utf8");
  return BuildGridManifestSchema.parse(JSON.parse(raw));
}

async function walkDir(
  baseDir: string,
  relPrefix: string,
  out: Record<string, string>
): Promise<void> {
  const entries = await fs.readdir(baseDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      const nextPrefix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      await walkDir(path.join(baseDir, entry.name), nextPrefix, out);
    } else if (entry.isFile()) {
      if (IGNORED_FILES.has(entry.name)) continue;
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const content = await fs.readFile(path.join(baseDir, entry.name), "utf8");
      out[relPath] = content;
    }
  }
}

export async function readTemplateFiles(templateDir: string): Promise<Record<string, string>> {
  const fullDir = resolveTemplatePath(templateDir);
  const files: Record<string, string> = {};
  await walkDir(fullDir, "", files);
  return files;
}

export function mergeWorkspaceFiles(
  baselineFiles: Record<string, string>,
  overlay: WorkspaceOverlay,
  lockedPaths: string[]
): MergedWorkspaceFile[] {
  const deletedSet = new Set(overlay.deletedFiles);
  const merged = new Map<string, MergedWorkspaceFile>();

  for (const [filePath, content] of Object.entries(baselineFiles)) {
    const locked = isPathLocked(filePath, lockedPaths);
    if (!locked && deletedSet.has(filePath)) continue;

    const modified = !locked && Object.prototype.hasOwnProperty.call(overlay.modifiedFiles, filePath);
    merged.set(filePath, {
      path: filePath,
      content: modified ? overlay.modifiedFiles[filePath]! : content,
      locked,
      isModified: modified,
      isCustom: false,
    });
  }

  for (const [filePath, content] of Object.entries(overlay.modifiedFiles)) {
    if (Object.prototype.hasOwnProperty.call(baselineFiles, filePath)) continue;
    if (isPathLocked(filePath, lockedPaths)) continue;
    merged.set(filePath, {
      path: filePath,
      content,
      locked: false,
      isModified: true,
      isCustom: true,
    });
  }

  return Array.from(merged.values()).sort((a, b) => a.path.localeCompare(b.path));
}
