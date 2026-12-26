import type { FastifyReply, FastifyRequest } from "fastify";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { type AuthPrincipal, verifyAccessToken } from "./tokens.js";

declare module "fastify" {
  interface FastifyRequest {
    authUser?: AuthPrincipal;
  }
}

export async function requireAuth(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const header = request.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    throw new AppError(401, "UNAUTHORIZED", "Missing or malformed Authorization header");
  }

  const token = header.slice("Bearer ".length).trim();
  if (!token) {
    throw new AppError(401, "UNAUTHORIZED", "Missing bearer token");
  }

  try {
    request.authUser = await verifyAccessToken(token);
  } catch {
    throw new AppError(401, "TOKEN_EXPIRED_OR_INVALID", "Access token is invalid or expired");
  }
}

export async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await requireAuth(request, reply);
  if (request.authUser?.role !== "ADMIN") {
    throw new AppError(403, "FORBIDDEN", "Admin privileges required");
  }

  const userRecord = await prisma.user.findUnique({
    where: { id: request.authUser.userId },
    select: { role: true, status: true },
  });

  if (!userRecord || userRecord.role !== "ADMIN" || userRecord.status !== "ACTIVE") {
    throw new AppError(403, "FORBIDDEN", "Active administrator account required");
  }
}
