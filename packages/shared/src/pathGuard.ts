const FORBIDDEN_SEGMENTS = new Set([".git", "node_modules", ".", ".."]);

/**
 * Canonicalizes a repository-relative path and rejects traversal or forbidden paths.
 * Returns null if the path is unsafe or invalid.
 */
export function normalizeRepoPath(rawPath: string): string | null {
  if (!rawPath || rawPath.includes("\0")) return null;
  // Reject Windows drive letters (e.g. C:\...) or absolute UNC/root paths
  if (/^[a-zA-Z]:/.test(rawPath) || rawPath.startsWith("/") || rawPath.startsWith("\\")) {
    return null;
  }

  const posix = rawPath.replace(/\\/g, "/");
  const segments = posix.split("/").filter((seg) => seg.length > 0);
  if (segments.length === 0) return null;

  for (const seg of segments) {
    if (FORBIDDEN_SEGMENTS.has(seg)) return null;
  }

  return segments.join("/");
}

function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, "/").replace(/^\/+/, "");
  let regex = "^";
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i]!;
    if (ch === "*") {
      if (normalized[i + 1] === "*") {
        if (normalized[i + 2] === "/") {
          regex += "(?:.*/)?";
          i += 3;
          continue;
        }
        regex += ".*";
        i += 2;
        continue;
      }
      regex += "[^/]*";
      i += 1;
    } else if (ch === "?") {
      regex += "[^/]";
      i += 1;
    } else if (".+^${}()|[]\\".includes(ch)) {
      regex += `\\${ch}`;
      i += 1;
    } else {
      regex += ch;
      i += 1;
    }
  }

  regex += "$";
  return new RegExp(regex);
}

export function matchesGlobPattern(repoPath: string, pattern: string): boolean {
  const safePath = normalizeRepoPath(repoPath);
  if (!safePath) return false;
  return globToRegExp(pattern).test(safePath);
}

export function isPathLocked(rawPath: string, lockedPaths: string[]): boolean {
  const safePath = normalizeRepoPath(rawPath);
  if (!safePath) return true;
  return lockedPaths.some((pattern) => matchesGlobPattern(safePath, pattern));
}

export function isPathCreatable(
  rawPath: string,
  creatableRoots: string[],
  lockedPaths: string[]
): boolean {
  const safePath = normalizeRepoPath(rawPath);
  if (!safePath) return false;
  if (isPathLocked(safePath, lockedPaths)) return false;
  return creatableRoots.some((root) => matchesGlobPattern(safePath, root));
}
