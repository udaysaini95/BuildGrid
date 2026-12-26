import { z } from "zod";

export const AssessmentStatusSchema = z.enum([
  "DRAFT",
  "VALIDATING",
  "READY",
  "PUBLISHED",
  "ARCHIVED",
]);
export type AssessmentStatusInput = z.infer<typeof AssessmentStatusSchema>;

export const AdminImportRepositorySchema = z.discriminatedUnion("sourceType", [
  z.object({
    sourceType: z.literal("LOCAL_TEMPLATE"),
    templateSlug: z
      .string()
      .regex(/^[a-z0-9-]+$/, "Template folder slug must use lowercase letters, digits, or hyphens"),
    baseImageRef: z.string().min(3).max(160).optional(),
    publish: z.boolean().optional().default(false),
  }),
  z.object({
    sourceType: z.literal("GIT"),
    gitUrl: z
      .string()
      .trim()
      .url()
      .refine((url) => url.startsWith("https://"), {
        message: "Git repository URL must use https://",
      }),
    branch: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9._/-]{1,80}$/, "Invalid branch or ref name")
      .optional(),
    commitSha: z
      .string()
      .trim()
      .regex(/^[0-9a-fA-F]{7,40}$/, "Commit SHA must be a 7-40 character hex hash")
      .optional()
      .or(z.literal("").transform(() => undefined)),
    titleOverride: z.string().trim().min(3).max(160).optional(),
    difficultyOverride: z.enum(["EASY", "MEDIUM", "HARD"]).optional(),
    baseImageRef: z.string().min(3).max(160).optional(),
    publish: z.boolean().optional().default(false),
  }),
]);
export type AdminImportRepositoryInput = z.infer<typeof AdminImportRepositorySchema>;

export const AdminUpdateAssessmentStatusSchema = z.object({
  status: AssessmentStatusSchema,
});
export type AdminUpdateAssessmentStatusInput = z.infer<
  typeof AdminUpdateAssessmentStatusSchema
>;

export const AdminDemoResetSchema = z.object({
  confirm: z.literal("RESET_DEMO"),
});
export type AdminDemoResetInput = z.infer<typeof AdminDemoResetSchema>;

export const AdminUpdateUserRoleSchema = z.object({
  role: z.enum(["CANDIDATE", "ADMIN"]),
});
export type AdminUpdateUserRoleInput = z.infer<typeof AdminUpdateUserRoleSchema>;
