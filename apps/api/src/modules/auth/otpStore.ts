import { redis } from "../../lib/redis.js";

const OTP_KEY_PREFIX = "otp:signup:";

export interface OtpChallengeRecord {
  challengeId: string;
  displayName: string;
  passwordHash: string;
  otpHash: string;
  attemptCount: number;
  resendCount: number;
  expiresAtMs: number;
  lastSentAtMs: number;
}

export type ClaimOtpAttemptResult =
  | { status: "NOT_FOUND" }
  | { status: "EXPIRED" }
  | { status: "MAX_ATTEMPTS" }
  | {
      status: "OK";
      attemptCount: number;
      challengeId: string;
      displayName: string;
      passwordHash: string;
      otpHash: string;
    };

export function otpChallengeKey(email: string): string {
  return `${OTP_KEY_PREFIX}${email.trim().toLowerCase()}`;
}

/**
 * Atomically inspects expiry and attempt limits, increments attemptCount,
 * and returns the stored fields in a single Redis round-trip via Lua.
 */
const CLAIM_ATTEMPT_LUA = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  return { 'NOT_FOUND' }
end
local expiresAtMs = tonumber(redis.call('HGET', KEYS[1], 'expiresAtMs') or '0')
local nowMs = tonumber(ARGV[1])
if expiresAtMs <= nowMs then
  redis.call('DEL', KEYS[1])
  return { 'EXPIRED' }
end
local attemptCount = tonumber(redis.call('HGET', KEYS[1], 'attemptCount') or '0')
local maxAttempts = tonumber(ARGV[2])
if attemptCount >= maxAttempts then
  redis.call('DEL', KEYS[1])
  return { 'MAX_ATTEMPTS' }
end
local nextAttempt = redis.call('HINCRBY', KEYS[1], 'attemptCount', 1)
local vals = redis.call('HMGET', KEYS[1], 'challengeId', 'displayName', 'passwordHash', 'otpHash')
return { 'OK', tostring(nextAttempt), vals[1] or '', vals[2] or '', vals[3] or '', vals[4] or '' }
`;

/**
 * Atomically verifies challengeId ownership and deletes the Redis key so
 * concurrent verify requests cannot redeem the same OTP twice.
 */
const CONSUME_CHALLENGE_LUA = `
if redis.call('EXISTS', KEYS[1]) == 0 then
  return 0
end
local cid = redis.call('HGET', KEYS[1], 'challengeId')
if cid ~= ARGV[1] then
  return 0
end
redis.call('DEL', KEYS[1])
return 1
`;

export async function getOtpChallenge(email: string): Promise<OtpChallengeRecord | null> {
  const key = otpChallengeKey(email);
  const raw = await redis.hgetall(key);
  if (!raw || !raw.challengeId) {
    return null;
  }

  return {
    challengeId: raw.challengeId,
    displayName: raw.displayName ?? "",
    passwordHash: raw.passwordHash ?? "",
    otpHash: raw.otpHash ?? "",
    attemptCount: Number.parseInt(raw.attemptCount ?? "0", 10) || 0,
    resendCount: Number.parseInt(raw.resendCount ?? "0", 10) || 0,
    expiresAtMs: Number.parseInt(raw.expiresAtMs ?? "0", 10) || 0,
    lastSentAtMs: Number.parseInt(raw.lastSentAtMs ?? "0", 10) || 0,
  };
}

export async function saveOtpChallenge(
  email: string,
  record: OtpChallengeRecord,
  ttlSeconds: number
): Promise<void> {
  const key = otpChallengeKey(email);
  const ttlMs = Math.max(1000, Math.round(ttlSeconds * 1000));

  await redis
    .multi()
    .hset(key, {
      challengeId: record.challengeId,
      displayName: record.displayName,
      passwordHash: record.passwordHash,
      otpHash: record.otpHash,
      attemptCount: String(record.attemptCount),
      resendCount: String(record.resendCount),
      expiresAtMs: String(record.expiresAtMs),
      lastSentAtMs: String(record.lastSentAtMs),
    })
    .pexpire(key, ttlMs)
    .exec();
}

export async function claimOtpAttempt(
  email: string,
  nowMs: number,
  maxAttempts: number
): Promise<ClaimOtpAttemptResult> {
  const key = otpChallengeKey(email);
  const res = (await redis.eval(
    CLAIM_ATTEMPT_LUA,
    1,
    key,
    String(nowMs),
    String(maxAttempts)
  )) as string[];

  const status = res[0];
  if (status === "NOT_FOUND") return { status: "NOT_FOUND" };
  if (status === "EXPIRED") return { status: "EXPIRED" };
  if (status === "MAX_ATTEMPTS") return { status: "MAX_ATTEMPTS" };

  return {
    status: "OK",
    attemptCount: Number.parseInt(res[1] ?? "1", 10),
    challengeId: res[2] ?? "",
    displayName: res[3] ?? "",
    passwordHash: res[4] ?? "",
    otpHash: res[5] ?? "",
  };
}

export async function consumeOtpChallenge(
  email: string,
  expectedChallengeId: string
): Promise<boolean> {
  const key = otpChallengeKey(email);
  const deleted = await redis.eval(
    CONSUME_CHALLENGE_LUA,
    1,
    key,
    expectedChallengeId
  );
  return Number(deleted) === 1;
}

export async function deleteOtpChallenge(email: string): Promise<void> {
  await redis.del(otpChallengeKey(email));
}
