import crypto from "node:crypto";
import type { FastifyReply } from "fastify";
import { SignJWT, jwtVerify } from "jose";
import { env } from "../../config/env.js";

export type UserRole = "CANDIDATE" | "ADMIN";

export interface AuthPrincipal {
  userId: string;
  email: string;
  role: UserRole;
}

const accessSecretBytes = new TextEncoder().encode(env.JWT_ACCESS_SECRET);

export const REFRESH_COOKIE_NAME = "buildgrid_refresh";
export const OAUTH_TX_COOKIE_NAME = "buildgrid_oauth_tx";

export async function signAccessToken(principal: AuthPrincipal): Promise<string> {
  return new SignJWT({ email: principal.email, role: principal.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(principal.userId)
    .setIssuedAt()
    .setExpirationTime(env.JWT_ACCESS_EXPIRES_IN)
    .sign(accessSecretBytes);
}

export async function verifyAccessToken(token: string): Promise<AuthPrincipal> {
  const { payload } = await jwtVerify(token, accessSecretBytes);
  if (!payload.sub || typeof payload.email !== "string" || typeof payload.role !== "string") {
    throw new Error("Invalid token claims");
  }
  if (payload.role !== "CANDIDATE" && payload.role !== "ADMIN") {
    throw new Error("Invalid role claim");
  }
  return {
    userId: payload.sub,
    email: payload.email,
    role: payload.role,
  };
}

export function generateOpaqueRefreshToken(): string {
  return crypto.randomBytes(48).toString("base64url");
}

export function hashRefreshToken(rawToken: string): string {
  return crypto
    .createHmac("sha256", env.JWT_REFRESH_SECRET)
    .update(rawToken)
    .digest("hex");
}

export function setRefreshCookie(reply: FastifyReply, rawToken: string): void {
  reply.setCookie(REFRESH_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: "/api/auth",
    maxAge: env.JWT_REFRESH_DAYS * 24 * 60 * 60,
  });
}

export function clearRefreshCookie(reply: FastifyReply): void {
  reply.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: "/api/auth",
  });
}
