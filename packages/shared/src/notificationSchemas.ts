import { z } from "zod";

export const EmailProviderKindSchema = z.enum(["console", "smtp", "resend"]);
export type EmailProviderKind = z.infer<typeof EmailProviderKindSchema>;

export const UpdateEmailPreferencesSchema = z.object({
  newAssessmentEmails: z.boolean(),
});
export type UpdateEmailPreferencesInput = z.infer<typeof UpdateEmailPreferencesSchema>;

export const EmailWebhookEventSchema = z.object({
  type: z.string().min(1),
  data: z
    .object({
      to: z.union([z.string(), z.array(z.string())]).optional(),
      email: z.string().optional(),
      email_id: z.string().optional(),
    })
    .optional(),
  email: z.string().optional(),
});

export interface WelcomeEmailPayload {
  displayName: string;
  handle: string;
}

export interface EmailOtpEmailPayload {
  displayName: string;
  code: string;
  expiresMinutes: number;
}

export interface NewAssessmentEmailPayload {
  assessmentId: string;
  slug: string;
  title: string;
  description: string;
  difficulty: string;
  stackTags: string[];
}
