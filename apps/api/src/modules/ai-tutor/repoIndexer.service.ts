import { isPathLocked } from "@buildgrid/shared";
import { prisma } from "../../lib/prisma.js";
import { readTemplateFiles } from "../repositories/templateLoader.js";
import { chunkRepositoryFile, extractCallGraphEdges } from "./codeAnalyzer.js";
import { type AiModelProvider, defaultGeminiProvider } from "./geminiClient.js";

const INDEX_SKIP_FILES = new Set(["package-lock.json", "buildgrid.json"]);

function toPgVectorLiteral(values: number[]): string {
  return `[${values.map((n) => Number(n).toFixed(6)).join(",")}]`;
}

export async function indexRepositoryVersion(
  repositoryVersionId: string,
  provider: AiModelProvider = defaultGeminiProvider
): Promise<{ chunksCount: number; edgesCount: number; embedded: boolean }> {
  const repo = await prisma.repositoryVersion.findUnique({
    where: { id: repositoryVersionId },
  });
  if (!repo) {
    throw new Error(`RepositoryVersion ${repositoryVersionId} not found`);
  }

  await prisma.repositoryVersion.update({
    where: { id: repositoryVersionId },
    data: { indexStatus: "INDEXING" },
  });

  try {
    const allFiles = await readTemplateFiles(repo.templateDir);

    // Exclude locked test suites (`test/**`) and lockfiles from AI retrieval index
    const indexableFiles: Record<string, string> = {};
    for (const [filePath, content] of Object.entries(allFiles)) {
      if (INDEX_SKIP_FILES.has(filePath)) continue;
      if (filePath.startsWith("test/") || isPathLocked(filePath, ["test/**"])) continue;
      indexableFiles[filePath] = content;
    }

    const edges = extractCallGraphEdges(indexableFiles);
    const chunks = Object.entries(indexableFiles).flatMap(([filePath, content]) =>
      chunkRepositoryFile(filePath, content)
    );

    const createdChunkIds = await prisma.$transaction(async (tx) => {
      await tx.callGraphEdge.deleteMany({ where: { repositoryVersionId } });
      await tx.repoEmbeddingChunk.deleteMany({ where: { repositoryVersionId } });

      if (edges.length > 0) {
        await tx.callGraphEdge.createMany({
          data: edges.map((e) => ({
            repositoryVersionId,
            ...e,
          })),
        });
      }

      const ids: Array<{ id: string; text: string }> = [];
      for (const ch of chunks) {
        const row = await tx.repoEmbeddingChunk.create({
          data: {
            repositoryVersionId,
            filePath: ch.filePath,
            startLine: ch.startLine,
            endLine: ch.endLine,
            symbolName: ch.symbolName,
            content: ch.content,
          },
          select: { id: true },
        });
        ids.push({
          id: row.id,
          text: `File: ${ch.filePath} (lines ${ch.startLine}-${ch.endLine})${ch.symbolName ? ` symbol: ${ch.symbolName}` : ""}\n${ch.content}`,
        });
      }
      return ids;
    });

    let embedded = false;
    if (provider.isConfigured() && createdChunkIds.length > 0) {
      const BATCH_SIZE = 20;
      let quotaExhausted = false;
      for (let i = 0; i < createdChunkIds.length; i += BATCH_SIZE) {
        const batch = createdChunkIds.slice(i, i + BATCH_SIZE);
        let vectors: number[][] | null = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            vectors = await provider.embedTexts(batch.map((b) => b.text));
            break;
          } catch (embedErr) {
            const statusCode =
              typeof embedErr === "object" && embedErr !== null && "statusCode" in embedErr
                ? Number((embedErr as { statusCode: unknown }).statusCode)
                : 0;
            if (statusCode !== 429) {
              throw embedErr;
            }
            if (attempt === 1) {
              console.warn(
                "[repo-indexer] Gemini embedding quota exhausted; continuing with lexical + call-graph retrieval."
              );
              quotaExhausted = true;
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 3_000));
          }
        }
        if (quotaExhausted) break;
        if (!vectors) continue;
        for (let j = 0; j < batch.length; j++) {
          const vec = vectors[j];
          if (!vec || vec.length === 0) continue;
          const literal = toPgVectorLiteral(vec);
          await prisma.$executeRaw`
            UPDATE "RepoEmbeddingChunk"
            SET embedding = ${literal}::vector
            WHERE id = ${batch[j]!.id}
          `;
        }
      }
      embedded = !quotaExhausted;
    }

    await prisma.repositoryVersion.update({
      where: { id: repositoryVersionId },
      data: { indexStatus: "READY" },
    });

    return {
      chunksCount: createdChunkIds.length,
      edgesCount: edges.length,
      embedded,
    };
  } catch (err) {
    await prisma.repositoryVersion.update({
      where: { id: repositoryVersionId },
      data: { indexStatus: "FAILED" },
    });
    throw err;
  }
}
