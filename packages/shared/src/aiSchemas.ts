import { z } from "zod";

export const AiIntentSchema = z.enum([
  "EXPLANATION",
  "CALL_TRACE",
  "TEST_BRIEF",
  "HINT_REQUEST",
  "SOLUTION_SEEKING",
  "INJECTION",
]);
export type AiIntent = z.infer<typeof AiIntentSchema>;

export const AiCitationSchema = z.object({
  filePath: z.string(),
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1).optional(),
});
export type AiCitation = z.infer<typeof AiCitationSchema>;

export const AiSendMessageSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  attachedFiles: z.array(z.string().min(1)).max(5).optional().default([]),
  activeFilePath: z.string().optional(),
});
export type AiSendMessageInput = z.infer<typeof AiSendMessageSchema>;
