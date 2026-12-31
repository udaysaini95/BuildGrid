import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load monorepo root .env when running from apps/api
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WEB_URL: z.string().url().default("http://localhost:3000"),
  API_URL: z.string().url().default("http://localhost:4000"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  GOOGLE_CLIENT_ID: z.string().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
  GOOGLE_REDIRECT_URI: z
    .string()
    .default("http://localhost:4000/api/auth/google/callback"),
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_CLASSIFIER_MODEL: z.string().default("gemini-3.5-flash-lite"),
  GEMINI_TUTOR_MODEL: z.string().default("gemini-3.5-flash"),
  GEMINI_EMBEDDING_MODEL: z.string().default("gemini-embedding-001"),
  GEMINI_EMBEDDING_DIMS: z.coerce.number().int().default(768),
  ADMIN_EMAILS: z.string().optional().default(""),
  PREVIEW_PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  PREVIEW_PUBLIC_URL: z.string().url().default("http://127.0.0.1:4100"),
  PREVIEW_IDLE_TIMEOUT_SEC: z.coerce.number().int().min(1).max(3600).default(600),
  PREVIEW_MAX_CONCURRENT_GLOBAL: z.coerce.number().int().min(1).max(50).default(5),
  EMAIL_PROVIDER: z.enum(["console", "smtp", "resend"]).default("console"),
  EMAIL_FROM: z.string().min(3).default("BuildGrid <noreply@buildgrid.local>"),
  EMAIL_WEBHOOK_SECRET: z.string().optional().default(""),
});

export type AppEnv = z.infer<typeof EnvSchema>;
export const env: AppEnv = EnvSchema.parse(process.env);

export function isAllowlistedAdminEmail(
  email: string,
  allowlistCsv: string = env.ADMIN_EMAILS
): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !allowlistCsv) return false;
  return allowlistCsv
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(normalized);
}
