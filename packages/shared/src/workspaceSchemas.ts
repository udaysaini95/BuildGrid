import { z } from "zod";

export const WorkspacePatchSchema = z.object({
  expectedRevision: z.number().int().min(1),
  upserts: z.record(z.string(), z.string()).optional().default({}),
  deletes: z.array(z.string()).optional().default([]),
});
export type WorkspacePatchInput = z.infer<typeof WorkspacePatchSchema>;

export const TerminalExecSchema = z.object({
  command: z.string().trim().min(1).max(400),
});
export type TerminalExecInput = z.infer<typeof TerminalExecSchema>;
