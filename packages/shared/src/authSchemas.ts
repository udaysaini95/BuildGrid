import { z } from "zod";

export const OTP_EXPIRY_SECONDS = 600;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_RESENDS = 5;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "10minutemail.com",
  "10minutemail.net",
  "dispostable.com",
  "fakeinbox.com",
  "getnada.com",
  "guerrillamail.com",
  "guerrillamailblock.com",
  "maildrop.cc",
  "mailinator.com",
  "mohmal.com",
  "sharklasers.com",
  "temp-mail.org",
  "tempmail.com",
  "tempmail.net",
  "throwawaymail.com",
  "trashmail.com",
  "yopmail.com",
]);

export function isDisposableEmail(email: string): boolean {
  const atIndex = email.lastIndexOf("@");
  if (atIndex === -1) return false;
  const domain = email.slice(atIndex + 1).trim().toLowerCase();
  if (!domain) return false;
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return true;
  for (const blocked of DISPOSABLE_EMAIL_DOMAINS) {
    if (domain.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

export const RegisterSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(2).max(80),
});
export type RegisterInput = z.infer<typeof RegisterSchema>;

export const VerifyRegisterOtpSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Verification code must be 6 digits"),
});
export type VerifyRegisterOtpInput = z.infer<typeof VerifyRegisterOtpSchema>;

export const ResendRegisterOtpSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(255),
});
export type ResendRegisterOtpInput = z.infer<typeof ResendRegisterOtpSchema>;

export interface RegisterOtpPendingResponse {
  verificationRequired: true;
  email: string;
  expiresInSec: number;
  resendCooldownSec: number;
}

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
    .regex(/^[a-z0-9_-]{3,32}$/, "Username must be 3-32 chars (a-z, 0-9, _, -)")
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
