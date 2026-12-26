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
      .url()
      .refine((url) => url.startsWith("https://"), {
        message: "Git repository URL must use https://",
      }),
    commitSha: z
      .string()
      .regex(/^[0-9a-fA-F]{7,40}$/, "Commit SHA must be a 7-40 character hex hash"),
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
