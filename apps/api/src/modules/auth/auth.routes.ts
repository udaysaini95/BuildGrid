import {
  LoginSchema,
  RegisterSchema,
  ResendRegisterOtpSchema,
  VerifyRegisterOtpSchema,
} from "@buildgrid/shared";
import type { FastifyInstance } from "fastify";
import { env } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { createRateLimiter } from "../../lib/rateLimit.js";
import {
  createGoogleOAuthTransaction,
  exchangeGoogleCode,
  loginWithEmail,
  requestRegisterOtp,
  resendRegisterOtp,
  revokeRefreshToken,
  rotateRefreshToken,
  verifyRegisterOtp,
} from "./auth.service.js";
import {
  OAUTH_TX_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  clearRefreshCookie,
  setRefreshCookie,
} from "./tokens.js";

export interface AuthRoutesOptions {
  authRateLimitMax?: number;
  rateLimitNamespace?: string;
  onOtpIssued?: (info: { email: string; code: string }) => void;
}

export async function authRoutes(
  app: FastifyInstance,
  options: AuthRoutesOptions = {}
): Promise<void> {
  const maxPerMinute = options.authRateLimitMax ?? 60;
  const authWriteLimiter = createRateLimiter({
    scope: "auth-write",
    max: maxPerMinute,
    windowSec: 60,
    namespace: options.rateLimitNamespace,
  });

  app.post(
    "/api/auth/register",
    { preHandler: authWriteLimiter },
    async (request, reply) => {
      const input = RegisterSchema.parse(request.body);
      const pending = await requestRegisterOtp(input, {
        onOtpIssued: options.onOtpIssued,
      });
      return reply.status(202).send(pending);
    }
  );

  app.post(
    "/api/auth/register/verify-otp",
    { preHandler: authWriteLimiter },
    async (request, reply) => {
      const input = VerifyRegisterOtpSchema.parse(request.body);
      const session = await verifyRegisterOtp(input);
      setRefreshCookie(reply, session.rawRefreshToken);
      return reply.status(201).send({
        accessToken: session.accessToken,
        user: session.user,
      });
    }
  );

  app.post(
    "/api/auth/register/resend-otp",
    { preHandler: authWriteLimiter },
    async (request, reply) => {
      const input = ResendRegisterOtpSchema.parse(request.body);
      const result = await resendRegisterOtp(input, {
        onOtpIssued: options.onOtpIssued,
      });
      return reply.status(200).send(result);
    }
  );

  app.post(
    "/api/auth/login",
    { preHandler: authWriteLimiter },
    async (request, reply) => {
      const input = LoginSchema.parse(request.body);
      const session = await loginWithEmail(input);
      setRefreshCookie(reply, session.rawRefreshToken);
      return reply.status(200).send({
        accessToken: session.accessToken,
        user: session.user,
      });
    }
  );

  app.post("/api/auth/refresh", async (request, reply) => {
    const rawToken = request.cookies[REFRESH_COOKIE_NAME];
    if (!rawToken) {
      throw new AppError(401, "NO_REFRESH_TOKEN", "Refresh cookie missing");
    }
    try {
      const session = await rotateRefreshToken(rawToken);
      setRefreshCookie(reply, session.rawRefreshToken);
      return reply.status(200).send({
        accessToken: session.accessToken,
        user: session.user,
      });
    } catch (err) {
      clearRefreshCookie(reply);
      throw err;
    }
  });

  app.post("/api/auth/logout", async (request, reply) => {
    const rawToken = request.cookies[REFRESH_COOKIE_NAME];
    await revokeRefreshToken(rawToken);
    clearRefreshCookie(reply);
    return reply.status(200).send({ ok: true });
  });

  app.get("/api/auth/google", async (_request, reply) => {
    const tx = createGoogleOAuthTransaction();
    reply.setCookie(
      OAUTH_TX_COOKIE_NAME,
      JSON.stringify({ state: tx.state, codeVerifier: tx.codeVerifier }),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: env.NODE_ENV === "production",
        path: "/api/auth/google",
        maxAge: 10 * 60, // 10 minutes
      }
    );
    return reply.redirect(tx.url);
  });

  app.get("/api/auth/google/callback", async (request, reply) => {
    const query = request.query as { code?: string; state?: string; error?: string };
    const txCookieRaw = request.cookies[OAUTH_TX_COOKIE_NAME];

    reply.clearCookie(OAUTH_TX_COOKIE_NAME, {
      httpOnly: true,
      sameSite: "lax",
      secure: env.NODE_ENV === "production",
      path: "/api/auth/google",
    });

    if (query.error || !query.code || !query.state || !txCookieRaw) {
      return reply.redirect(`${env.WEB_URL}/login?error=google_oauth_denied`);
    }

    let parsedTx: { state?: string; codeVerifier?: string };
    try {
      parsedTx = JSON.parse(txCookieRaw) as { state?: string; codeVerifier?: string };
    } catch {
      return reply.redirect(`${env.WEB_URL}/login?error=invalid_oauth_state`);
    }

    if (!parsedTx.state || !parsedTx.codeVerifier || parsedTx.state !== query.state) {
      return reply.redirect(`${env.WEB_URL}/login?error=oauth_state_mismatch`);
    }

    try {
      const session = await exchangeGoogleCode(query.code, parsedTx.codeVerifier);
      setRefreshCookie(reply, session.rawRefreshToken);
      // Do not pass tokens in URL query parameters; frontend exchanges cookie via /api/auth/refresh
      return reply.redirect(`${env.WEB_URL}/auth/callback`);
    } catch {
      return reply.redirect(`${env.WEB_URL}/login?error=google_oauth_failed`);
    }
  });
}
