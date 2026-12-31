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

function slugifyRepoName(raw: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/\.git$/i, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return clean.length >= 2 ? clean : `repo-${Date.now()}`;
}

function extractTestTitles(files: Record<string, string>) {
  const found: Array<{ id: string; title: string; briefSummary: string }> = [];
  const seen = new Set<string>();
  const testCallRe = /\b(?:it|test)\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\]){3,140})\1/g;

  for (const [filePath, content] of Object.entries(files)) {
    const isTest =
      filePath.startsWith("test/") ||
      filePath.startsWith("tests/") ||
      /\.test\.[cm]?[jt]sx?$/.test(filePath);
    if (!isTest) continue;

    for (const m of content.matchAll(testCallRe)) {
      const title = m[2]!.trim();
      if (!seen.has(title)) {
        seen.add(title);
        found.push({
          id: `t-${found.length + 1}`,
          title,
          briefSummary: `Public test check from ${filePath}: ${title}`,
        });
      }
      if (found.length >= 100) return found;
    }
  }

  if (found.length === 0) {
    found.push({
      id: "suite-pass",
      title: "Repository test suite passes",
      briefSummary: "Verifies the repository's configured npm test suite exits cleanly.",
    });
  }
  return found;
}

export async function loadOrSynthesizeManifest(
  repoDir: string,
  options: { gitUrl?: string; titleOverride?: string; difficultyOverride?: "EASY" | "MEDIUM" | "HARD" } = {}
): Promise<{ manifest: BuildGridManifest; synthesized: boolean }> {
  try {
    const manifest = await loadTemplateManifest(repoDir);
    return { manifest, synthesized: false };
  } catch {
    // Fallback for standard GitHub Node/Express repositories without buildgrid.json
  }

  const fullDir = resolveTemplatePath(repoDir);
  let pkg: {
    name?: string;
    description?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts?: Record<string, string>;
  } | null = null;

  try {
    pkg = JSON.parse(await fs.readFile(path.join(fullDir, "package.json"), "utf8"));
  } catch {
    throw new Error("Repository must contain a valid buildgrid.json or package.json");
  }

  const allFiles = await readTemplateFiles(fullDir);
  const urlBase = options.gitUrl
    ? options.gitUrl.replace(/\/+$/, "").split("/").pop() ?? "imported-repo"
    : pkg?.name ?? "imported-repo";

  const slug = slugifyRepoName(urlBase);
  const title = (options.titleOverride || pkg?.name || slug).slice(0, 160);
  const rawDesc =
    pkg?.description?.trim() ||
    `Imported repository assessment for ${title}. Inspect source files, pass the test suite, and submit.`;
  const description = rawDesc.length >= 10 ? rawDesc.slice(0, 2000) : `${rawDesc} (repository task)`;

  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  const tags: string[] = ["Node.js"];
  if (deps.express) tags.push("Express");
  if (deps.mongoose || deps.mongodb || deps["mongodb-memory-server"]) tags.push("MongoDB");
  if (deps.react || deps.next) tags.push("React");
  if (deps.typescript) tags.push("TypeScript");
  if (deps.vitest || deps.jest) tags.push(deps.vitest ? "Vitest" : "Jest");
  if (deps.ioredis || deps.redis) tags.push("Redis");

  const hasBackend = Object.keys(allFiles).some((p) => p.startsWith("backend/"));
  const hasSrc = Object.keys(allFiles).some((p) => p.startsWith("src/"));
  const hasFrontend = Object.keys(allFiles).some((p) => p.startsWith("frontend/"));

  const lockedPaths = [
    "README.md",
    "test/**",
    "tests/**",
    "package.json",
    "package-lock.json",
    "buildgrid.json",
  ];
  if (hasFrontend) lockedPaths.push("frontend/**");

  const creatableRoots = hasBackend ? ["backend/**"] : hasSrc ? ["src/**"] : ["src/**", "backend/**"];

  const manifest = BuildGridManifestSchema.parse({
    slug,
    title: title.length >= 3 ? title : `Repo ${slug}`,
    description,
    difficulty: options.difficultyOverride ?? "MEDIUM",
    stackTags: tags.slice(0, 12),
    lockedPaths,
    creatableRoots,
    testCommand: pkg?.scripts?.test ? "npm test" : "npx vitest run",
    testCases: extractTestTitles(allFiles),
  });

  return { manifest, synthesized: true };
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
