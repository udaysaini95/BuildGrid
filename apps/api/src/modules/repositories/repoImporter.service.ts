import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AdminImportRepositoryInput, BuildGridManifest } from "@buildgrid/shared";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { indexRepositoryVersion } from "../ai-tutor/repoIndexer.service.js";
import { invalidateAssessmentCatalogCache } from "../assessments/assessmentCache.js";
import { captureFrontendPreviewSnapshot } from "./previewSnapshot.js";
import {
  loadOrSynthesizeManifest,
  loadTemplateManifest,
  resolveTemplatePath,
} from "./templateLoader.js";

export interface SeedTemplateResult {
  repositoryVersionId: string;
  assessmentId: string;
  slug: string;
  testCount: number;
}

export interface AdminImportResult extends SeedTemplateResult {
  gitUrl: string | null;
  commitSha: string;
  validationStatus: "PENDING" | "VALIDATED";
  assessmentStatus: "DRAFT" | "PUBLISHED";
  indexStatus: string;
  chunksCount: number;
  edgesCount: number;
  synthesizedManifest: boolean;
}

function runGit(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, {
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new AppError(504, "GIT_TIMEOUT", "Git clone/checkout timed out after 30s"));
    }, 30000);

    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new AppError(500, "GIT_EXEC_ERROR", err.message));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else
        reject(
          new AppError(
            400,
            "GIT_IMPORT_FAILED",
            `Git failed (exit ${code}): ${(stderr || stdout).slice(0, 400)}`
          )
        );
    });
  });
}

async function upsertRepositoryFromManifest(params: {
  manifest: BuildGridManifest;
  templateDir: string;
  gitUrl: string | null;
  commitSha: string;
  baseImageRef: string;
  createdById: string | null;
  validationStatus: "PENDING" | "VALIDATED";
  assessmentStatus: "DRAFT" | "READY" | "PUBLISHED";
}): Promise<SeedTemplateResult> {
  const { manifest } = params;
  return prisma.$transaction(async (tx) => {
    const repoVersion = await tx.repositoryVersion.upsert({
      where: { slug: manifest.slug },
      update: {
        title: manifest.title,
        description: manifest.description,
        difficulty: manifest.difficulty,
        stackTags: manifest.stackTags,
        gitUrl: params.gitUrl,
        commitSha: params.commitSha,
        baseImageRef: params.baseImageRef,
        templateDir: params.templateDir,
        durationSec: manifest.durationSeconds,
        maxAttempts: manifest.maxAttempts,
        runCooldownSec: manifest.runCooldownSeconds,
        aiQuota: manifest.aiMessageQuota,
        lockedPaths: manifest.lockedPaths,
        creatableRoots: manifest.creatableRoots,
        evalTimeoutSec: manifest.timeoutSeconds,
        testCommand: manifest.testCommand,
        previewConfig: manifest.previewConfig ?? undefined,
        validationStatus: params.validationStatus,
      },
      create: {
        slug: manifest.slug,
        title: manifest.title,
        description: manifest.description,
        difficulty: manifest.difficulty,
        stackTags: manifest.stackTags,
        gitUrl: params.gitUrl,
        commitSha: params.commitSha,
        baseImageRef: params.baseImageRef,
        templateDir: params.templateDir,
        durationSec: manifest.durationSeconds,
        maxAttempts: manifest.maxAttempts,
        runCooldownSec: manifest.runCooldownSeconds,
        aiQuota: manifest.aiMessageQuota,
        lockedPaths: manifest.lockedPaths,
        creatableRoots: manifest.creatableRoots,
        evalTimeoutSec: manifest.timeoutSeconds,
        testCommand: manifest.testCommand,
        previewConfig: manifest.previewConfig ?? undefined,
        validationStatus: params.validationStatus,
      },
    });

    let assessment = await tx.assessment.findFirst({
      where: { repositoryVersionId: repoVersion.id },
    });

    if (!assessment) {
      assessment = await tx.assessment.create({
        data: {
          repositoryVersionId: repoVersion.id,
          createdById: params.createdById,
          status: params.assessmentStatus,
          publishedAt: params.assessmentStatus === "PUBLISHED" ? new Date() : null,
        },
      });
    } else if (params.assessmentStatus === "PUBLISHED" && assessment.status !== "PUBLISHED") {
      assessment = await tx.assessment.update({
        where: { id: assessment.id },
        data: { status: "PUBLISHED", publishedAt: new Date() },
      });
    } else if (params.assessmentStatus === "DRAFT" && assessment.status === "PUBLISHED") {
      assessment = await tx.assessment.update({
        where: { id: assessment.id },
        data: { status: "DRAFT", publishedAt: null },
      });
    }

    await tx.testCaseDefinition.deleteMany({
      where: { assessmentId: assessment.id },
    });

    await tx.testCaseDefinition.createMany({
      data: manifest.testCases.map((tc, index) => ({
        assessmentId: assessment!.id,
        externalId: tc.id,
        title: tc.title,
        briefSummary: tc.briefSummary,
        orderIndex: index,
      })),
    });

    return {
      repositoryVersionId: repoVersion.id,
      assessmentId: assessment.id,
      slug: manifest.slug,
      testCount: manifest.testCases.length,
    };
  }).then(async (res) => {
    await invalidateAssessmentCatalogCache(manifest.slug);
    return res;
  });
}

/**
 * Reads `templates/<folder>/buildgrid.json` and upserts the RepositoryVersion,
 * Assessment, and dynamic 1..N TestCaseDefinition records.
 */
export async function seedLocalTemplate(
  templateFolderName: string,
  options: { publish?: boolean; baseImageRef?: string } = {}
): Promise<SeedTemplateResult> {
  const templateDir = `templates/${templateFolderName}`;
  const manifest = await loadTemplateManifest(templateDir);
  const publish = options.publish ?? true;
  const baseImageRef =
    options.baseImageRef ?? `buildgrid-sandbox-${templateFolderName}:local`;
  const commitSha = crypto
    .createHash("sha256")
    .update(JSON.stringify(manifest))
    .digest("hex")
    .slice(0, 12);

  return upsertRepositoryFromManifest({
    manifest,
    templateDir,
    gitUrl: null,
    commitSha,
    baseImageRef,
    createdById: null,
    validationStatus: "VALIDATED",
    assessmentStatus: publish ? "PUBLISHED" : "READY",
  });
}

/**
 * Admin importer supporting local curated templates (`templates/<slug>`)
 * and pinned remote HTTPS Git repositories (`gitUrl + commitSha`).
 */
export async function importRepositorySource(
  input: AdminImportRepositoryInput,
  createdById: string
): Promise<AdminImportResult> {
  if (input.publish) {
    throw new AppError(
      400,
      "VALIDATION_REQUIRED",
      "Imported repositories start in DRAFT and must pass Validate Harness before publishing"
    );
  }

  let templateDir: string;
  let manifest: BuildGridManifest;
  let gitUrl: string | null = null;
  let commitSha: string;
  let baseImageRef: string;
  let synthesizedManifest = false;

  if (input.sourceType === "LOCAL_TEMPLATE") {
    templateDir = `templates/${input.templateSlug}`;
    try {
      manifest = await loadTemplateManifest(templateDir);
    } catch (err) {
      throw new AppError(
        400,
        "INVALID_REPOSITORY",
        `Failed to load valid buildgrid.json from ${templateDir}: ${
          err instanceof Error ? err.message : "unknown error"
        }`
      );
    }
    commitSha = crypto
      .createHash("sha256")
      .update(JSON.stringify(manifest))
      .digest("hex")
      .slice(0, 12);
    baseImageRef =
      input.baseImageRef ?? `buildgrid-sandbox-${input.templateSlug}:local`;
  } else {
    gitUrl = input.gitUrl.replace(/\/+$/, "");
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "bg-git-import-"));
    try {
      const cloneDir = path.join(tempRoot, "repo");
      if (input.commitSha) {
        await runGit(["clone", "--no-checkout", "--depth", "1", gitUrl, cloneDir]);
        try {
          await runGit(["-C", cloneDir, "checkout", input.commitSha]);
        } catch {
          await runGit(["-C", cloneDir, "fetch", "--unshallow"]);
          await runGit(["-C", cloneDir, "checkout", input.commitSha]);
        }
        commitSha = input.commitSha;
      } else {
        const cloneArgs = ["clone", "--depth", "1"];
        if (input.branch) {
          cloneArgs.push("--branch", input.branch);
        }
        cloneArgs.push(gitUrl, cloneDir);
        await runGit(cloneArgs);
        const rev = await runGit(["-C", cloneDir, "rev-parse", "HEAD"]);
        commitSha = rev.stdout.trim();
      }

      try {
        const loaded = await loadOrSynthesizeManifest(cloneDir, {
          gitUrl,
          titleOverride: input.titleOverride,
          difficultyOverride: input.difficultyOverride,
        });
        manifest = loaded.manifest;
        synthesizedManifest = loaded.synthesized;
      } catch (err) {
        throw new AppError(
          400,
          "INVALID_REPOSITORY",
          `Repository import failed: ${err instanceof Error ? err.message : "unknown error"}`
        );
      }

      await fs.rm(path.join(cloneDir, ".git"), { recursive: true, force: true });
      const relImportDir = `storage/imported/${manifest.slug}-${commitSha.slice(0, 12)}`;
      const absDest = resolveTemplatePath(relImportDir);
      await fs.rm(absDest, { recursive: true, force: true });
      await fs.mkdir(path.dirname(absDest), { recursive: true });
      await fs.cp(cloneDir, absDest, { recursive: true });
      templateDir = relImportDir;
      baseImageRef = input.baseImageRef ?? `buildgrid-sandbox-${manifest.slug}:local`;
    } finally {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  }

  const seeded = await upsertRepositoryFromManifest({
    manifest,
    templateDir,
    gitUrl,
    commitSha,
    baseImageRef,
    createdById,
    validationStatus: "PENDING",
    assessmentStatus: "DRAFT",
  });

  await captureFrontendPreviewSnapshot(manifest.slug, templateDir);
  const indexResult = await indexRepositoryVersion(seeded.repositoryVersionId);
  const refreshedRepo = await prisma.repositoryVersion.findUnique({
    where: { id: seeded.repositoryVersionId },
    select: { indexStatus: true },
  });

  return {
    ...seeded,
    gitUrl,
    commitSha,
    validationStatus: "PENDING",
    assessmentStatus: "DRAFT",
    indexStatus: refreshedRepo?.indexStatus ?? "READY",
    chunksCount: indexResult.chunksCount,
    edgesCount: indexResult.edgesCount,
    synthesizedManifest,
  };
}
