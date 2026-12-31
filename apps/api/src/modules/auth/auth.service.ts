import crypto from "node:crypto";
import {
  type LoginInput,
  OTP_EXPIRY_SECONDS,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_RESENDS,
  OTP_RESEND_COOLDOWN_SECONDS,
  type RegisterInput,
  type RegisterOtpPendingResponse,
  type ResendRegisterOtpInput,
  type VerifyRegisterOtpInput,
  isDisposableEmail,
} from "@buildgrid/shared";
import argon2 from "argon2";
import { env, isAllowlistedAdminEmail } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import {
  enqueueEmailDeliveryJob,
  queueOtpEmailTx,
  queueWelcomeEmailTx,
} from "../notifications/emailOutbox.js";
import {
  type UserRole,
  generateOpaqueRefreshToken,
  hashRefreshToken,
  signAccessToken,
} from "./tokens.js";

export interface AuthResponseUser {
  id: string;
  email: string;
  role: UserRole;
  profile: {
    displayName: string;
    handle: string;
    avatarUrl: string | null;
  };
}

export interface IssuedAuthSession {
  accessToken: string;
  rawRefreshToken: string;
  user: AuthResponseUser;
}

function buildHandleBase(seed: string): string {
  const slug = seed
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 22);
  return slug.length >= 3 ? slug : "dev";
}

async function generateUniqueHandle(seed: string): Promise<string> {
  const base = buildHandleBase(seed);
  for (let i = 0; i < 6; i++) {
    const suffix = i === 0 ? "" : `-${crypto.randomBytes(2).toString("hex")}`;
    const candidate = `${base}${suffix}`.slice(0, 32);
    const existing = await prisma.userProfile.findUnique({
      where: { handle: candidate },
      select: { userId: true },
    });
    if (!existing) return candidate;
  }
  return `user-${crypto.randomBytes(4).toString("hex")}`;
}

function refreshExpiryDate(): Date {
  return new Date(Date.now() + env.JWT_REFRESH_DAYS * 24 * 60 * 60 * 1000);
}

async function issueNewTokenFamily(user: {
  id: string;
  email: string;
  role: UserRole;
  profile: { displayName: string; handle: string; avatarUrl: string | null } | null;
}): Promise<IssuedAuthSession> {
  const rawRefreshToken = generateOpaqueRefreshToken();
  const tokenHash = hashRefreshToken(rawRefreshToken);
  const familyId = crypto.randomUUID();

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash,
      familyId,
      expiresAt: refreshExpiryDate(),
    },
  });

  const accessToken = await signAccessToken({
    userId: user.id,
    email: user.email,
    role: user.role,
  });

  return {
    accessToken,
    rawRefreshToken,
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      profile: user.profile ?? {
        displayName: user.email.split("@")[0] ?? "Developer",
        handle: user.id.slice(0, 8),
        avatarUrl: null,
      },
    },
  };
}

export interface OtpServiceOptions {
  onOtpIssued?: (info: { email: string; code: string }) => void;
}

function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100_000, 1_000_000));
}

function hmacOtpCode(email: string, code: string): string {
  return crypto
    .createHmac("sha256", env.JWT_ACCESS_SECRET)
    .update(`${email.trim().toLowerCase()}:${code}`)
    .digest("hex");
}

function verifyOtpHash(email: string, code: string, storedHash: string): boolean {
  const expected = hmacOtpCode(email, code);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(storedHash, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function requestRegisterOtp(
  input: RegisterInput,
  options: OtpServiceOptions = {}
): Promise<RegisterOtpPendingResponse> {
  const normalizedEmail = input.email.trim().toLowerCase();

  if (isDisposableEmail(normalizedEmail)) {
    throw new AppError(
      400,
      "DISPOSABLE_EMAIL_NOT_ALLOWED",
      "Disposable or temporary email addresses are not allowed. Please use a permanent email."
    );
  }

  const suppressed = await prisma.emailSuppression.findUnique({
    where: { email: normalizedEmail },
    select: { reason: true },
  });
  if (suppressed) {
    throw new AppError(
      400,
      "EMAIL_DELIVERY_BLOCKED",
      "This email address cannot receive verification emails due to a previous bounce or complaint."
    );
  }

  const existing = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true },
  });
  if (existing) {
    throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists");
  }

  const now = new Date();
  const existingChallenge = await prisma.emailOtpChallenge.findUnique({
    where: { email: normalizedEmail },
  });

  const hasActiveChallenge = Boolean(existingChallenge && existingChallenge.expiresAt > now);
  if (hasActiveChallenge && existingChallenge) {
    const elapsedMs = now.getTime() - existingChallenge.lastSentAt.getTime();
    const cooldownMs = OTP_RESEND_COOLDOWN_SECONDS * 1000;
    if (elapsedMs < cooldownMs) {
      const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
      throw new AppError(
        429,
        "OTP_COOLDOWN",
        `Please wait ${retryAfterSec}s before requesting a new verification code.`,
        { retryAfterSec }
      );
    }
    if (existingChallenge.resendCount >= OTP_MAX_RESENDS) {
      throw new AppError(
        429,
        "OTP_RESEND_LIMIT",
        "Maximum verification code requests reached. Please wait until your current code expires."
      );
    }
  }

  const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
  const code = generateSixDigitOtp();
  const otpHash = hmacOtpCode(normalizedEmail, code);
  const expiresAt = new Date(now.getTime() + OTP_EXPIRY_SECONDS * 1000);
  const expiresMinutes = Math.max(1, Math.round(OTP_EXPIRY_SECONDS / 60));

  const deliveryRef = await prisma.$transaction(async (tx) => {
    const challenge = hasActiveChallenge
      ? await tx.emailOtpChallenge.update({
          where: { email: normalizedEmail },
          data: {
            displayName: input.displayName,
            passwordHash,
            otpHash,
            attemptCount: 0,
            resendCount: { increment: 1 },
            expiresAt,
            lastSentAt: now,
          },
        })
      : await tx.emailOtpChallenge.upsert({
          where: { email: normalizedEmail },
          update: {
            displayName: input.displayName,
            passwordHash,
            otpHash,
            attemptCount: 0,
            resendCount: 0,
            expiresAt,
            lastSentAt: now,
          },
          create: {
            email: normalizedEmail,
            displayName: input.displayName,
            passwordHash,
            otpHash,
            attemptCount: 0,
            resendCount: 0,
            expiresAt,
            lastSentAt: now,
          },
        });

    return queueOtpEmailTx(tx, {
      challengeId: challenge.id,
      version: challenge.resendCount,
      sentAtMs: challenge.lastSentAt.getTime(),
      email: normalizedEmail,
      displayName: input.displayName,
      code,
      expiresMinutes,
    });
  });

  await enqueueEmailDeliveryJob(deliveryRef, 1);
  options.onOtpIssued?.({ email: normalizedEmail, code });

  return {
    verificationRequired: true,
    email: normalizedEmail,
    expiresInSec: OTP_EXPIRY_SECONDS,
    resendCooldownSec: OTP_RESEND_COOLDOWN_SECONDS,
  };
}

export async function resendRegisterOtp(
  input: ResendRegisterOtpInput,
  options: OtpServiceOptions = {}
): Promise<{
  sent: true;
  email: string;
  expiresInSec: number;
  resendCooldownSec: number;
}> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const existingUser = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true },
  });
  if (existingUser) {
    throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists");
  }

  const now = new Date();
  const challenge = await prisma.emailOtpChallenge.findUnique({
    where: { email: normalizedEmail },
  });

  if (!challenge || challenge.expiresAt <= now) {
    if (challenge) {
      await prisma.emailOtpChallenge.deleteMany({ where: { id: challenge.id } });
    }
    throw new AppError(
      404,
      "OTP_CHALLENGE_NOT_FOUND",
      "Your verification session has expired. Please submit the signup form again."
    );
  }

  const elapsedMs = now.getTime() - challenge.lastSentAt.getTime();
  const cooldownMs = OTP_RESEND_COOLDOWN_SECONDS * 1000;
  if (elapsedMs < cooldownMs) {
    const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
    throw new AppError(
      429,
      "OTP_COOLDOWN",
      `Please wait ${retryAfterSec}s before requesting another verification code.`,
      { retryAfterSec }
    );
  }

  if (challenge.resendCount >= OTP_MAX_RESENDS) {
    throw new AppError(
      429,
      "OTP_RESEND_LIMIT",
      "Maximum verification code resends reached. Please wait until this code expires and start again."
    );
  }

  const code = generateSixDigitOtp();
  const otpHash = hmacOtpCode(normalizedEmail, code);
  const expiresAt = new Date(now.getTime() + OTP_EXPIRY_SECONDS * 1000);
  const expiresMinutes = Math.max(1, Math.round(OTP_EXPIRY_SECONDS / 60));

  const deliveryRef = await prisma.$transaction(async (tx) => {
    const updated = await tx.emailOtpChallenge.update({
      where: { id: challenge.id },
      data: {
        otpHash,
        attemptCount: 0,
        resendCount: { increment: 1 },
        expiresAt,
        lastSentAt: now,
      },
    });

    return queueOtpEmailTx(tx, {
      challengeId: updated.id,
      version: updated.resendCount,
      sentAtMs: updated.lastSentAt.getTime(),
      email: normalizedEmail,
      displayName: updated.displayName,
      code,
      expiresMinutes,
    });
  });

  await enqueueEmailDeliveryJob(deliveryRef, 1);
  options.onOtpIssued?.({ email: normalizedEmail, code });

  return {
    sent: true,
    email: normalizedEmail,
    expiresInSec: OTP_EXPIRY_SECONDS,
    resendCooldownSec: OTP_RESEND_COOLDOWN_SECONDS,
  };
}

export async function verifyRegisterOtp(
  input: VerifyRegisterOtpInput
): Promise<IssuedAuthSession> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const now = new Date();

  const challenge = await prisma.emailOtpChallenge.findUnique({
    where: { email: normalizedEmail },
  });

  if (!challenge) {
    throw new AppError(
      400,
      "OTP_CHALLENGE_NOT_FOUND",
      "No active verification code found for this email. Please sign up again."
    );
  }

  if (challenge.expiresAt <= now) {
    await prisma.emailOtpChallenge.deleteMany({ where: { id: challenge.id } });
    throw new AppError(
      400,
      "OTP_EXPIRED",
      "Verification code has expired. Please create a new signup request."
    );
  }

  // Atomic increment enforces max-attempt budget under concurrent requests
  const claimAttempt = await prisma.emailOtpChallenge.updateMany({
    where: {
      id: challenge.id,
      attemptCount: { lt: OTP_MAX_ATTEMPTS },
      expiresAt: { gt: now },
    },
    data: { attemptCount: { increment: 1 } },
  });

  if (claimAttempt.count === 0) {
    await prisma.emailOtpChallenge.deleteMany({ where: { id: challenge.id } });
    throw new AppError(
      429,
      "OTP_MAX_ATTEMPTS",
      "Too many incorrect attempts. Please request a new verification code."
    );
  }

  const isMatch = verifyOtpHash(normalizedEmail, input.code, challenge.otpHash);
  if (!isMatch) {
    const attemptsUsed = challenge.attemptCount + 1;
    if (attemptsUsed >= OTP_MAX_ATTEMPTS) {
      await prisma.emailOtpChallenge.deleteMany({ where: { id: challenge.id } });
      throw new AppError(
        429,
        "OTP_MAX_ATTEMPTS",
        "Too many incorrect verification attempts. Please register again for a fresh code."
      );
    }

    const attemptsRemaining = OTP_MAX_ATTEMPTS - attemptsUsed;
    throw new AppError(
      400,
      "INVALID_OTP",
      `Invalid verification code. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? "" : "s"} remaining.`,
      { attemptsRemaining }
    );
  }

  const handle = await generateUniqueHandle(
    challenge.displayName || normalizedEmail.split("@")[0] || "dev"
  );
  const initialRole: UserRole = isAllowlistedAdminEmail(normalizedEmail) ? "ADMIN" : "CANDIDATE";

  const { created, deliveryRef } = await prisma.$transaction(async (tx) => {
    const consumed = await tx.emailOtpChallenge.deleteMany({
      where: { id: challenge.id },
    });
    if (consumed.count !== 1) {
      throw new AppError(409, "OTP_ALREADY_USED", "Verification code has already been used");
    }

    const existingUser = await tx.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });
    if (existingUser) {
      throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists");
    }

    const created = await tx.user.create({
      data: {
        email: normalizedEmail,
        emailVerifiedAt: new Date(),
        passwordHash: challenge.passwordHash,
        role: initialRole,
        profile: {
          create: {
            displayName: challenge.displayName,
            handle,
          },
        },
      },
      include: {
        profile: {
          select: { displayName: true, handle: true, avatarUrl: true },
        },
      },
    });

    const deliveryRef = await queueWelcomeEmailTx(tx, {
      userId: created.id,
      email: created.email,
      displayName: created.profile?.displayName ?? challenge.displayName,
      handle: created.profile?.handle ?? handle,
    });

    return { created, deliveryRef };
  });

  await enqueueEmailDeliveryJob(deliveryRef, 1);

  return issueNewTokenFamily(created);
}

export async function loginWithEmail(input: LoginInput): Promise<IssuedAuthSession> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    include: {
      profile: {
        select: { displayName: true, handle: true, avatarUrl: true },
      },
    },
  });

  if (!user || !user.passwordHash) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  if (user.status !== "ACTIVE") {
    throw new AppError(403, "ACCOUNT_SUSPENDED", "Account is suspended");
  }

  if (!user.emailVerifiedAt) {
    throw new AppError(
      403,
      "EMAIL_NOT_VERIFIED",
      "Please verify your email address before signing in."
    );
  }

  const valid = await argon2.verify(user.passwordHash, input.password);
  if (!valid) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");
  }

  let effectiveRole = user.role;
  if (effectiveRole !== "ADMIN" && isAllowlistedAdminEmail(user.email)) {
    await prisma.user.update({
      where: { id: user.id },
      data: { role: "ADMIN" },
    });
    effectiveRole = "ADMIN";
  }

  return issueNewTokenFamily({ ...user, role: effectiveRole });
}

export async function rotateRefreshToken(rawToken: string): Promise<IssuedAuthSession> {
  const tokenHash = hashRefreshToken(rawToken);

  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          profile: {
            select: { displayName: true, handle: true, avatarUrl: true },
          },
        },
      },
    },
  });

  if (!record) {
    throw new AppError(401, "INVALID_REFRESH_TOKEN", "Refresh session is invalid");
  }

  // Reuse detection: if an already-rotated token is presented again, revoke its entire family.
  if (record.revokedAt !== null) {
    await prisma.refreshToken.updateMany({
      where: { familyId: record.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw new AppError(
      401,
      "REFRESH_TOKEN_REUSED",
      "Session invalidated due to token reuse detection"
    );
  }

  if (record.expiresAt <= new Date() || record.user.status !== "ACTIVE") {
    await prisma.refreshToken.update({
      where: { id: record.id },
      data: { revokedAt: new Date() },
    });
    throw new AppError(401, "REFRESH_TOKEN_EXPIRED", "Refresh session expired");
  }

  const nextRawToken = generateOpaqueRefreshToken();
  const nextHash = hashRefreshToken(nextRawToken);

  await prisma.$transaction(async (tx) => {
    const nextRecord = await tx.refreshToken.create({
      data: {
        userId: record.userId,
        tokenHash: nextHash,
        familyId: record.familyId,
        expiresAt: refreshExpiryDate(),
      },
    });

    await tx.refreshToken.update({
      where: { id: record.id },
      data: {
        revokedAt: new Date(),
        replacedById: nextRecord.id,
      },
    });
  });

  let effectiveRole = record.user.role;
  if (effectiveRole !== "ADMIN" && isAllowlistedAdminEmail(record.user.email)) {
    await prisma.user.update({
      where: { id: record.user.id },
      data: { role: "ADMIN" },
    });
    effectiveRole = "ADMIN";
  }

  const accessToken = await signAccessToken({
    userId: record.user.id,
    email: record.user.email,
    role: effectiveRole,
  });

  return {
    accessToken,
    rawRefreshToken: nextRawToken,
    user: {
      id: record.user.id,
      email: record.user.email,
      role: effectiveRole,
      profile: record.user.profile ?? {
        displayName: record.user.email.split("@")[0] ?? "Developer",
        handle: record.user.id.slice(0, 8),
        avatarUrl: null,
      },
    },
  };
}

export async function revokeRefreshToken(rawToken?: string): Promise<void> {
  if (!rawToken) return;
  const tokenHash = hashRefreshToken(rawToken);
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    select: { familyId: true },
  });
  if (!existing) return;

  await prisma.refreshToken.updateMany({
    where: { familyId: existing.familyId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

function ensureGoogleOAuthConfigured(): { clientId: string; clientSecret: string } {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new AppError(
      503,
      "GOOGLE_OAUTH_NOT_CONFIGURED",
      "Google OAuth credentials are not configured on the server"
    );
  }
  return {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
  };
}

export function createGoogleOAuthTransaction(): {
  url: string;
  state: string;
  codeVerifier: string;
} {
  const { clientId } = ensureGoogleOAuthConfigured();
  const state = crypto.randomBytes(24).toString("base64url");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });

  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    state,
    codeVerifier,
  };
}

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
}

interface GoogleUserInfo {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

export async function exchangeGoogleCode(
  code: string,
  codeVerifier: string
): Promise<IssuedAuthSession> {
  const { clientId, clientSecret } = ensureGoogleOAuthConfigured();

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      code_verifier: codeVerifier,
      grant_type: "authorization_code",
      redirect_uri: env.GOOGLE_REDIRECT_URI,
    }),
  });

  if (!tokenRes.ok) {
    throw new AppError(401, "GOOGLE_TOKEN_EXCHANGE_FAILED", "Failed to verify Google login code");
  }

  const tokenData = (await tokenRes.json()) as GoogleTokenResponse;
  if (!tokenData.access_token) {
    throw new AppError(401, "GOOGLE_TOKEN_MISSING", "Google did not return an access token");
  }

  const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });

  if (!profileRes.ok) {
    throw new AppError(401, "GOOGLE_PROFILE_FETCH_FAILED", "Failed to fetch Google user profile");
  }

  const googleUser = (await profileRes.json()) as GoogleUserInfo;
  if (!googleUser.sub || !googleUser.email || googleUser.email_verified !== true) {
    throw new AppError(401, "GOOGLE_EMAIL_UNVERIFIED", "Verified Google email is required");
  }

  const normalizedEmail = googleUser.email.toLowerCase();
  const displayName = (googleUser.name ?? normalizedEmail.split("@")[0] ?? "Developer").slice(0, 80);

  let user = await prisma.user.findFirst({
    where: {
      OR: [{ googleId: googleUser.sub }, { email: normalizedEmail }],
    },
    include: {
      profile: {
        select: { displayName: true, handle: true, avatarUrl: true },
      },
    },
  });

  if (user) {
    if (user.status !== "ACTIVE") {
      throw new AppError(403, "ACCOUNT_SUSPENDED", "Account is suspended");
    }
    const needsAdminPromo = user.role !== "ADMIN" && isAllowlistedAdminEmail(normalizedEmail);
    if (!user.googleId || needsAdminPromo || !user.emailVerifiedAt) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          googleId: user.googleId ?? googleUser.sub,
          emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
          role: needsAdminPromo ? "ADMIN" : user.role,
          profile: user.profile
            ? undefined
            : {
                create: {
                  displayName,
                  handle: await generateUniqueHandle(displayName),
                  avatarUrl: googleUser.picture ?? null,
                },
              },
        },
        include: {
          profile: {
            select: { displayName: true, handle: true, avatarUrl: true },
          },
        },
      });
    }
  } else {
    const handle = await generateUniqueHandle(displayName);
    const initialRole: UserRole = isAllowlistedAdminEmail(normalizedEmail) ? "ADMIN" : "CANDIDATE";
    const { created, deliveryRef } = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: normalizedEmail,
          emailVerifiedAt: new Date(),
          googleId: googleUser.sub,
          role: initialRole,
          profile: {
            create: {
              displayName,
              handle,
              avatarUrl: googleUser.picture ?? null,
            },
          },
        },
        include: {
          profile: {
            select: { displayName: true, handle: true, avatarUrl: true },
          },
        },
      });

      const deliveryRef = await queueWelcomeEmailTx(tx, {
        userId: created.id,
        email: created.email,
        displayName: created.profile?.displayName ?? displayName,
        handle: created.profile?.handle ?? handle,
      });

      return { created, deliveryRef };
    });

    user = created;
    await enqueueEmailDeliveryJob(deliveryRef, 1);
  }

  // Clear any uncompleted bot/pending OTP challenge for a verified Google address
  await prisma.emailOtpChallenge.deleteMany({ where: { email: normalizedEmail } });

  return issueNewTokenFamily(user);
}
