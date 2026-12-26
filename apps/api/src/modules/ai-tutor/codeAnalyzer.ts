import { createRequire } from "node:module";
import path from "node:path";
import type * as tsTypes from "typescript";

const require = createRequire(import.meta.url);
const ts = require("typescript") as typeof tsTypes;

export interface RepoChunkInput {
  filePath: string;
  startLine: number;
  endLine: number;
  symbolName: string | null;
  content: string;
}

export interface CallGraphEdgeInput {
  callerFile: string;
  callerSymbol: string;
  calleeFile: string;
  calleeSymbol: string;
  callLine: number;
}

const CODE_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx"]);

function isCodeFile(filePath: string): boolean {
  const ext = path.posix.extname(filePath).toLowerCase();
  return CODE_EXTENSIONS.has(ext);
}

function sliceLines(lines: string[], startLine: number, endLine: number): string {
  return lines.slice(startLine - 1, endLine).join("\n");
}

function slidingWindowChunks(
  filePath: string,
  lines: string[],
  windowSize = 60,
  overlap = 10
): RepoChunkInput[] {
  if (lines.length === 0) return [];
  const chunks: RepoChunkInput[] = [];
  let start = 1;
  while (start <= lines.length) {
    const end = Math.min(lines.length, start + windowSize - 1);
    const content = sliceLines(lines, start, end).trim();
    if (content) {
      chunks.push({
        filePath,
        startLine: start,
        endLine: end,
        symbolName: null,
        content,
      });
    }
    if (end === lines.length) break;
    start = end - overlap + 1;
  }
  return chunks;
}

/**
 * Splits a repository file into AST symbol-aligned chunks (for JS/TS)
 * or overlapping line windows (for Markdown/JSON/large blocks).
 */
export function chunkRepositoryFile(filePath: string, rawContent: string): RepoChunkInput[] {
  const lines = rawContent.split(/\r?\n/);
  if (lines.length === 0) return [];

  if (!isCodeFile(filePath) || lines.length <= 50) {
    return slidingWindowChunks(filePath, lines);
  }

  const sf = ts.createSourceFile(filePath, rawContent, ts.ScriptTarget.Latest, true);
  const chunks: RepoChunkInput[] = [];

  for (const stmt of sf.statements) {
    const startPos = stmt.getStart(sf);
    const startLine = sf.getLineAndCharacterOfPosition(startPos).line + 1;
    const endLine = sf.getLineAndCharacterOfPosition(stmt.getEnd()).line + 1;

    let symbolName: string | null = null;
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      symbolName = stmt.name.text;
    } else if (ts.isClassDeclaration(stmt) && stmt.name) {
      symbolName = stmt.name.text;
    } else if (ts.isVariableStatement(stmt)) {
      const firstDecl = stmt.declarationList.declarations[0];
      if (firstDecl && ts.isIdentifier(firstDecl.name)) {
        symbolName = firstDecl.name.text;
      }
    }

    if (endLine - startLine + 1 > 80) {
      chunks.push(...slidingWindowChunks(filePath, lines.slice(startLine - 1, endLine)).map((c) => ({
        ...c,
        startLine: startLine + c.startLine - 1,
        endLine: startLine + c.endLine - 1,
        symbolName,
      })));
    } else if (symbolName) {
      const content = sliceLines(lines, startLine, endLine).trim();
      if (content) {
        chunks.push({ filePath, startLine, endLine, symbolName, content });
      }
    }
  }

  return chunks.length > 0 ? chunks : slidingWindowChunks(filePath, lines);
}

function resolveRelativeImport(
  fromFile: string,
  specifier: string,
  knownFiles: Set<string>
): string | null {
  if (!specifier.startsWith(".")) return null;
  const fromDir = path.posix.dirname(fromFile);
  const joined = path.posix.normalize(path.posix.join(fromDir, specifier));

  if (knownFiles.has(joined)) return joined;
  for (const ext of [".js", ".ts", ".jsx", ".tsx", ".mjs"]) {
    if (knownFiles.has(`${joined}${ext}`)) return `${joined}${ext}`;
    if (knownFiles.has(`${joined}/index${ext}`)) return `${joined}/index${ext}`;
  }
  return joined;
}

interface ImportedBinding {
  targetFile: string;
  importedName: string;
}

/**
 * Extracts cross-file import & call-graph edges using TypeScript's AST parser.
 */
export function extractCallGraphEdges(files: Record<string, string>): CallGraphEdgeInput[] {
  const knownFiles = new Set(Object.keys(files));
  const edges: CallGraphEdgeInput[] = [];
  const seenKeys = new Set<string>();

  const pushEdge = (edge: CallGraphEdgeInput) => {
    const key = `${edge.callerFile}|${edge.callerSymbol}|${edge.calleeFile}|${edge.calleeSymbol}|${edge.callLine}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    edges.push(edge);
  };

  for (const [filePath, content] of Object.entries(files)) {
    if (!isCodeFile(filePath)) continue;

    const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true);
    const imports = new Map<string, ImportedBinding>();

    for (const stmt of sf.statements) {
      if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
      const targetFile = resolveRelativeImport(
        filePath,
        stmt.moduleSpecifier.text,
        knownFiles
      );
      if (!targetFile) continue;

      const clause = stmt.importClause;
      if (!clause) continue;
      if (clause.name) {
        imports.set(clause.name.text, { targetFile, importedName: "default" });
      }
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const el of clause.namedBindings.elements) {
          const importedName = (el.propertyName ?? el.name).text;
          imports.set(el.name.text, { targetFile, importedName });
        }
      }
    }

    if (imports.size === 0) continue;

    const visit = (node: tsTypes.Node, currentCaller: string) => {
      let nextCaller = currentCaller;

      if (ts.isFunctionDeclaration(node) && node.name) {
        nextCaller = node.name.text;
      } else if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
        nextCaller = node.name.text;
      } else if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
      ) {
        nextCaller = node.name.text;
      }

      if (ts.isCallExpression(node)) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

        // Direct call: searchMovies(...)
        if (ts.isIdentifier(node.expression)) {
          const binding = imports.get(node.expression.text);
          if (binding) {
            pushEdge({
              callerFile: filePath,
              callerSymbol: nextCaller,
              calleeFile: binding.targetFile,
              calleeSymbol: binding.importedName,
              callLine: line,
            });
          }
        }

        // Method call on imported object: Movie.find(...) or app.use("/api", movieRoutes)
        if (ts.isPropertyAccessExpression(node.expression)) {
          const obj = node.expression.expression;
          if (ts.isIdentifier(obj)) {
            const binding = imports.get(obj.text);
            if (binding) {
              pushEdge({
                callerFile: filePath,
                callerSymbol: nextCaller,
                calleeFile: binding.targetFile,
                calleeSymbol: `${binding.importedName}.${node.expression.name.text}`,
                callLine: line,
              });
            }
          }

          // Express route wiring / middleware callback references: router.get("/movies", listMovies)
          for (const arg of node.arguments) {
            if (ts.isIdentifier(arg)) {
              const argBinding = imports.get(arg.text);
              if (argBinding) {
                const routeArg =
                  node.arguments[0] && ts.isStringLiteral(node.arguments[0])
                    ? `(${node.arguments[0].text})`
                    : "";
                pushEdge({
                  callerFile: filePath,
                  callerSymbol: `${obj.getText(sf)}.${node.expression.name.text}${routeArg}`,
                  calleeFile: argBinding.targetFile,
                  calleeSymbol: argBinding.importedName,
                  callLine: line,
                });
              }
            }
          }
        }
      }

      ts.forEachChild(node, (child) => visit(child, nextCaller));
    };

    ts.forEachChild(sf, (child) => visit(child, "<module>"));
  }

  return edges;
}
