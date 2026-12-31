import crypto from "node:crypto";
import {
  EmailWebhookEventSchema,
  UpdateEmailPreferencesSchema,
} from "@buildgrid/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { generateUnsubscribeToken } from "./emailOutbox.js";

const UnsubscribeQuerySchema = z.object({
  token: z.string().min(8).max(256),
});

interface RawBodyRequest extends FastifyRequest {
  rawBody?: Buffer;
}

function timingSafeHexMatch(expectedHex: string, actualHex: string): boolean {
  const cleanActual = actualHex.replace(/^sha256=/i, "").trim().toLowerCase();
  const cleanExpected = expectedHex.trim().toLowerCase();
  if (cleanActual.length !== cleanExpected.length || cleanActual.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(
    Buffer.from(cleanExpected, "utf8"),
    Buffer.from(cleanActual, "utf8")
  );
}

function verifySvixSignature(
  rawBody: Buffer,
  headers: Record<string, string | string[] | undefined>,
  secret: string
): boolean {
  const svixId = headers["svix-id"];
  const svixTimestamp = headers["svix-timestamp"];
  const svixSig = headers["svix-signature"];
  if (
    typeof svixId !== "string" ||
    typeof svixTimestamp !== "string" ||
    typeof svixSig !== "string"
  ) {
    return false;
  }

  const tsSec = Number(svixTimestamp);
  if (!Number.isFinite(tsSec) || Math.abs(Math.floor(Date.now() / 1000) - tsSec) > 300) {
    return false;
  }

  const secretKey = secret.startsWith("whsec_")
    ? Buffer.from(secret.slice("whsec_".length), "base64")
    : Buffer.from(secret, "utf8");
  const signedPayload = `${svixId}.${svixTimestamp}.${rawBody.toString("utf8")}`;
  const expectedB64 = crypto
    .createHmac("sha256", secretKey)
    .update(signedPayload)
    .digest("base64");

  const signatures = svixSig.split(" ").map((entry) => entry.trim()).filter(Boolean);
  for (const part of signatures) {
    const [, value] = part.split(",");
    if (!value) continue;
    const expectedBuf = Buffer.from(expectedB64, "utf8");
    const actualBuf = Buffer.from(value, "utf8");
    if (
      expectedBuf.length === actualBuf.length &&
      crypto.timingSafeEqual(expectedBuf, actualBuf)
    ) {
      return true;
    }
  }
  return false;
}

function verifyWebhookSignature(
  rawBody: Buffer,
  headers: Record<string, string | string[] | undefined>,
  secret: string
): boolean {
  const directSig = headers["x-buildgrid-signature"];
  if (typeof directSig === "string") {
    const expectedHex = crypto
      .createHmac("sha256", secret)
      .update(rawBody)
      .digest("hex");
    return timingSafeHexMatch(expectedHex, directSig);
  }

  return verifySvixSignature(rawBody, headers, secret);
}

function extractNormalizedEmail(rawCandidate: string | undefined): string | null {
  if (!rawCandidate) return null;
  const angleMatch = rawCandidate.match(/<([^>]+)>/);
  const extracted = (angleMatch?.[1] ?? rawCandidate).trim().toLowerCase();
  return extracted.includes("@") ? extracted : null;
}

function renderUnsubscribeHtml(params: {
  title: string;
  message: string;
  webUrl: string;
  ok: boolean;
}): string {
  const profileUrl = `${params.webUrl.replace(/\/+$/, "")}/profile`;
  const accentColor = params.ok ? "#34d399" : "#f87171";
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${params.title} — BuildGrid</title>
  </head>
  <body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#09090b;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:24px;">
    <div style="max-width:440px;width:100%;background:#0e1014;border:1px solid #202328;border-radius:12px;padding:28px;">
      <div style="font-size:12px;font-family:monospace;color:${accentColor};margin-bottom:10px;">BuildGrid Email Preferences</div>
      <h1 style="margin:0 0 10px;font-size:20px;font-weight:600;">${params.title}</h1>
      <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#a1a1aa;">${params.message}</p>
      <a href="${profileUrl}" style="display:inline-block;background:#10b981;color:#052e16;font-size:13px;font-weight:700;text-decoration:none;padding:10px 18px;border-radius:8px;">Manage in Profile &rarr;</a>
    </div>
  </body>
</html>`;
}

export async function notificationsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/notifications/preferences", { preHandler: requireAuth }, async (request) => {
    const userId = request.authUser!.userId;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, emailPreference: true },
    });

    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "User account no longer exists");
    }

    const pref =
      user.emailPreference ??
      (await prisma.userEmailPreference.upsert({
        where: { userId },
        update: {},
        create: {
          userId,
          newAssessmentEmails: true,
          unsubscribeToken: generateUnsubscribeToken(),
        },
      }));

    const suppression = await prisma.emailSuppression.findUnique({
      where: { email: user.email.trim().toLowerCase() },
      select: { reason: true },
    });

    return {
      preferences: {
        newAssessmentEmails: pref.newAssessmentEmails,
        emailSuppressed: Boolean(suppression),
        suppressionReason: suppression?.reason ?? null,
        updatedAt: pref.updatedAt,
      },
    };
  });

  app.patch("/api/notifications/preferences", { preHandler: requireAuth }, async (request) => {
    const userId = request.authUser!.userId;
    const parsed = UpdateEmailPreferencesSchema.safeParse(request.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Invalid notification preference payload",
        parsed.error.flatten()
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });
    if (!user) {
      throw new AppError(404, "USER_NOT_FOUND", "User account no longer exists");
    }

    const pref = await prisma.userEmailPreference.upsert({
      where: { userId },
      update: { newAssessmentEmails: parsed.data.newAssessmentEmails },
      create: {
        userId,
        newAssessmentEmails: parsed.data.newAssessmentEmails,
        unsubscribeToken: generateUnsubscribeToken(),
      },
    });

    const suppression = await prisma.emailSuppression.findUnique({
      where: { email: user.email.trim().toLowerCase() },
      select: { reason: true },
    });

    return {
      preferences: {
        newAssessmentEmails: pref.newAssessmentEmails,
        emailSuppressed: Boolean(suppression),
        suppressionReason: suppression?.reason ?? null,
        updatedAt: pref.updatedAt,
      },
    };
  });

  // Encapsulated scope so RFC 8058 form-urlencoded POST unsubscribes work without affecting global parsers
  await app.register(async function unsubscribeScope(scope) {
    scope.addContentTypeParser(
      "application/x-www-form-urlencoded",
      { parseAs: "string" },
      (_req, body, done) => {
        done(null, body);
      }
    );

    const handleUnsubscribe = async (tokenRaw: unknown) => {
      const parsed = UnsubscribeQuerySchema.safeParse({ token: tokenRaw });
      if (!parsed.success) {
        return { found: false as const, validFormat: false as const };
      }

      const pref = await prisma.userEmailPreference.findUnique({
        where: { unsubscribeToken: parsed.data.token },
        select: { userId: true },
      });
      if (!pref) {
        return { found: false as const, validFormat: true as const };
      }

      await prisma.userEmailPreference.update({
        where: { userId: pref.userId },
        data: { newAssessmentEmails: false },
      });

      return { found: true as const, validFormat: true as const };
    };

    scope.get("/api/notifications/unsubscribe", async (request, reply) => {
      const query = request.query as { token?: unknown };
      const result = await handleUnsubscribe(query.token);

      if (!result.found) {
        const html = renderUnsubscribeHtml({
          title: result.validFormat ? "Unsubscribe link not found" : "Invalid unsubscribe link",
          message:
            "This unsubscribe link is invalid or belongs to an account that no longer exists. Sign in to update your preferences directly.",
          webUrl: env.WEB_URL,
          ok: false,
        });
        return reply.status(result.validFormat ? 404 : 400).type("text/html; charset=utf-8").send(html);
      }

      const html = renderUnsubscribeHtml({
        title: "Unsubscribed from assessment alerts",
        message:
          "You will no longer receive BuildGrid emails when new repository assessments are published. You can re-enable alerts anytime from your profile.",
        webUrl: env.WEB_URL,
        ok: true,
      });
      return reply.status(200).type("text/html; charset=utf-8").send(html);
    });

    scope.post("/api/notifications/unsubscribe", async (request, reply) => {
      const query = request.query as { token?: unknown };
      const result = await handleUnsubscribe(query.token);

      if (!result.found) {
        throw new AppError(
          result.validFormat ? 404 : 400,
          result.validFormat ? "INVALID_UNSUBSCRIBE_TOKEN" : "VALIDATION_ERROR",
          "Unsubscribe token is missing or invalid"
        );
      }

      return reply.status(200).send({ ok: true, unsubscribed: true });
    });
  });

  // Scoped JSON parser preserves exact raw bytes for constant-time HMAC webhook verification
  await app.register(async function webhookScope(scope) {
    scope.addContentTypeParser(
      "application/json",
      { parseAs: "buffer" },
      (req, body, done) => {
        const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
        (req as RawBodyRequest).rawBody = buf;
        if (buf.length === 0) {
          done(null, {});
          return;
        }
        try {
          done(null, JSON.parse(buf.toString("utf8")));
        } catch (err) {
          done(err as Error, undefined);
        }
      }
    );

    scope.post("/api/webhooks/email", async (request, reply) => {
      const secret = env.EMAIL_WEBHOOK_SECRET || process.env.EMAIL_WEBHOOK_SECRET || "";
      const rawReq = request as RawBodyRequest;
      const rawBody = rawReq.rawBody ?? Buffer.from(JSON.stringify(request.body ?? {}), "utf8");

      if (secret) {
        if (!verifyWebhookSignature(rawBody, request.headers, secret)) {
          throw new AppError(401, "INVALID_WEBHOOK_SIGNATURE", "Webhook signature verification failed");
        }
      } else if (env.NODE_ENV === "production") {
        throw new AppError(
          503,
          "WEBHOOK_SECRET_MISSING",
          "EMAIL_WEBHOOK_SECRET must be configured in production"
        );
      }

      const parsed = EmailWebhookEventSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Invalid email webhook payload",
          parsed.error.flatten()
        );
      }

      const event = parsed.data;
      const eventType = event.type.trim().toLowerCase();
      const rawTo = event.data?.to;
      const targetEmail = extractNormalizedEmail(
        (Array.isArray(rawTo) ? rawTo[0] : rawTo) ?? event.data?.email ?? event.email
      );
      const providerMessageId = event.data?.email_id;

      if (eventType === "email.bounced" || eventType === "hard_bounce" || eventType === "bounce") {
        if (targetEmail) {
          await prisma.emailSuppression.upsert({
            where: { email: targetEmail },
            update: { reason: "HARD_BOUNCE" },
            create: { email: targetEmail, reason: "HARD_BOUNCE" },
          });
        }
        if (providerMessageId) {
          await prisma.emailDelivery.updateMany({
            where: { providerMessageId },
            data: { status: "SUPPRESSED", lastError: `Webhook: ${event.type}` },
          });
        }
      } else if (
        eventType === "email.complained" ||
        eventType === "spam_complaint" ||
        eventType === "complaint"
      ) {
        if (targetEmail) {
          await prisma.emailSuppression.upsert({
            where: { email: targetEmail },
            update: { reason: "SPAM_COMPLAINT" },
            create: { email: targetEmail, reason: "SPAM_COMPLAINT" },
          });
          const user = await prisma.user.findUnique({
            where: { email: targetEmail },
            select: { id: true },
          });
          if (user) {
            await prisma.userEmailPreference.updateMany({
              where: { userId: user.id },
              data: { newAssessmentEmails: false },
            });
          }
        }
        if (providerMessageId) {
          await prisma.emailDelivery.updateMany({
            where: { providerMessageId },
            data: { status: "SUPPRESSED", lastError: `Webhook: ${event.type}` },
          });
        }
      } else if (eventType === "email.delivered") {
        if (providerMessageId) {
          await prisma.emailDelivery.updateMany({
            where: { providerMessageId, status: { not: "SUPPRESSED" } },
            data: { status: "SENT", sentAt: new Date() },
          });
        }
      }

      return reply.status(200).send({ ok: true, processed: true });
    });
  });
}
