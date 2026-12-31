import { z } from "zod";

export const DifficultySchema = z.enum(["EASY", "MEDIUM", "HARD"]);
export type Difficulty = z.infer<typeof DifficultySchema>;

export const TestCaseManifestSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(200),
  briefSummary: z.string().min(1).max(500),
});
export type TestCaseManifest = z.infer<typeof TestCaseManifestSchema>;

export const PreviewConfigSchema = z.object({
  startCommand: z.string().min(1),
  internalPort: z.number().int().min(1024).max(65535),
  initialRoute: z.string().default("/"),
  seedCommand: z.string().optional(),
});
export type PreviewConfig = z.infer<typeof PreviewConfigSchema>;

/**
 * Manifest schema expected in every curated assessment repository (`buildgrid.json`).
 * Supports 1..N public test cases per repository and optional Phase 2 preview settings.
 */
export const BuildGridManifestSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(3).max(160),
  description: z.string().min(10).max(2000),
  difficulty: DifficultySchema,
  stackTags: z.array(z.string().min(1).max(40)).min(1).max(12),
  durationSeconds: z.number().int().min(300).max(10800).default(2400),
  maxAttempts: z.number().int().min(1).max(10).default(3),
  runCooldownSeconds: z.number().int().min(5).max(120).default(20),
  aiMessageQuota: z.number().int().min(1).max(100).default(20),
  lockedPaths: z.array(z.string().min(1)).default([
    "test/**",
    "package.json",
    "package-lock.json",
    "buildgrid.json",
  ]),
  creatableRoots: z.array(z.string().min(1)).default(["backend/**"]),
  timeoutSeconds: z.number().int().min(10).max(180).default(45),
  testCommand: z.string().min(1).default("npm test"),
  testCases: z.array(TestCaseManifestSchema).min(1).max(100),
  previewConfig: PreviewConfigSchema.optional(),
});
export type BuildGridManifest = z.infer<typeof BuildGridManifestSchema>;
