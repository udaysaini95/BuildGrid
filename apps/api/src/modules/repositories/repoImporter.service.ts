import crypto from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { loadTemplateManifest } from "./templateLoader.js";

export interface SeedTemplateResult {
  repositoryVersionId: string;
  assessmentId: string;
  slug: string;
  testCount: number;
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

  return prisma.$transaction(async (tx) => {
    const repoVersion = await tx.repositoryVersion.upsert({
      where: { slug: manifest.slug },
      update: {
        title: manifest.title,
        description: manifest.description,
        difficulty: manifest.difficulty,
        stackTags: manifest.stackTags,
        commitSha,
        baseImageRef,
        templateDir,
        durationSec: manifest.durationSeconds,
        maxAttempts: manifest.maxAttempts,
        runCooldownSec: manifest.runCooldownSeconds,
        aiQuota: manifest.aiMessageQuota,
        lockedPaths: manifest.lockedPaths,
        creatableRoots: manifest.creatableRoots,
        testCommand: manifest.testCommand,
        previewConfig: manifest.previewConfig ?? undefined,
        validationStatus: "VALIDATED",
      },
      create: {
        slug: manifest.slug,
        title: manifest.title,
        description: manifest.description,
        difficulty: manifest.difficulty,
        stackTags: manifest.stackTags,
        commitSha,
        baseImageRef,
        templateDir,
        durationSec: manifest.durationSeconds,
        maxAttempts: manifest.maxAttempts,
        runCooldownSec: manifest.runCooldownSeconds,
        aiQuota: manifest.aiMessageQuota,
        lockedPaths: manifest.lockedPaths,
        creatableRoots: manifest.creatableRoots,
        testCommand: manifest.testCommand,
        previewConfig: manifest.previewConfig ?? undefined,
        validationStatus: "VALIDATED",
      },
    });

    let assessment = await tx.assessment.findFirst({
      where: { repositoryVersionId: repoVersion.id },
    });

    if (!assessment) {
      assessment = await tx.assessment.create({
        data: {
          repositoryVersionId: repoVersion.id,
          status: publish ? "PUBLISHED" : "READY",
          publishedAt: publish ? new Date() : null,
        },
      });
    } else if (publish && assessment.status !== "PUBLISHED") {
      assessment = await tx.assessment.update({
        where: { id: assessment.id },
        data: { status: "PUBLISHED", publishedAt: new Date() },
      });
    }

    // Re-sync test case definitions cleanly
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
  });
}
