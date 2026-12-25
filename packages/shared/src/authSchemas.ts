import { z } from "zod";

export const RegisterSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(2).max(80),
});
export type RegisterInput = z.infer<typeof RegisterSchema>;

export const LoginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const UpdateProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(80).optional(),
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]{3,32}$/, "Handle must be 3-32 chars (a-z, 0-9, _, -)")
    .optional(),
  bio: z.string().trim().max(400).nullable().optional(),
  githubUrl: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith("https://") || u.startsWith("http://"), "Must be HTTP(S) URL")
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
  avatarUrl: z
    .string()
    .trim()
    .url()
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null)),
});
export type UpdateProfileInput = z.infer<typeof UpdateProfileSchema>;
