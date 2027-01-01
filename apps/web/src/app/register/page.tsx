"use client";

import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Loader2,
  MailCheck,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { BuildGridLogo } from "@/components/BuildGridLogo";
import { useAuth } from "@/context/AuthContext";
import { API_URL, ApiClientError } from "@/lib/api";

interface RegisterOtpResponse {
  verificationRequired: true;
  email: string;
  expiresInSec: number;
  resendCooldownSec: number;
}

export default function RegisterPage() {
  const router = useRouter();
  const { setSession } = useAuth();

  const [step, setStep] = useState<"form" | "otp">("form");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [verifiedEmail, setVerifiedEmail] = useState("");
  const [cooldownSec, setCooldownSec] = useState(0);
  const [expiresMinutes, setExpiresMinutes] = useState(10);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = setInterval(() => {
      setCooldownSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSec]);

  async function handleStartRegistration(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setSubmitting(true);

    try {
      const res = await fetch(`${API_URL}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ displayName, email, password }),
      });
      const body = await res.json();
      if (!res.ok) {
        const retrySec = Number(body?.error?.details?.retryAfterSec);
        if (res.status === 429 && body?.error?.code === "OTP_COOLDOWN" && retrySec > 0) {
          setVerifiedEmail(email.trim().toLowerCase());
          setCooldownSec(retrySec);
          setStep("otp");
        }
        throw new ApiClientError(
          res.status,
          body?.error?.code ?? "REGISTER_FAILED",
          body?.error?.message ?? "Could not send verification code"
        );
      }

      const data = body as RegisterOtpResponse;
      setVerifiedEmail(data.email);
      setCooldownSec(data.resendCooldownSec ?? 60);
      setExpiresMinutes(Math.max(1, Math.round((data.expiresInSec ?? 600) / 60)));
      setOtpCode("");
      setInfoMessage(`6-digit verification code sent to ${data.email}`);
      setStep("otp");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start registration");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    if (otpCode.length !== 6) {
      setError("Please enter the 6-digit verification code");
      return;
    }

    setError(null);
    setInfoMessage(null);
    setSubmitting(true);

    try {
      const res = await fetch(`${API_URL}/api/auth/register/verify-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email: verifiedEmail, code: otpCode }),
      });
      const body = await res.json();
      if (!res.ok) {
        throw new ApiClientError(
          res.status,
          body?.error?.code ?? "OTP_VERIFY_FAILED",
          body?.error?.message ?? "Invalid verification code"
        );
      }
      setSession(body);
      router.push("/profile");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to verify email code");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendOtp() {
    if (cooldownSec > 0 || resending) return;
    setError(null);
    setInfoMessage(null);
    setResending(true);

    try {
      const res = await fetch(`${API_URL}/api/auth/register/resend-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email: verifiedEmail }),
      });
      const body = await res.json();
      if (!res.ok) {
        const retrySec = Number(body?.error?.details?.retryAfterSec);
        if (retrySec > 0) setCooldownSec(retrySec);
        throw new ApiClientError(
          res.status,
          body?.error?.code ?? "OTP_RESEND_FAILED",
          body?.error?.message ?? "Could not resend verification code"
        );
      }

      setCooldownSec(Number(body.resendCooldownSec ?? 60));
      setOtpCode("");
      setInfoMessage(`A fresh verification code was sent to ${verifiedEmail}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resend code");
    } finally {
      setResending(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-md items-center px-4 py-12">
      <div className="w-full rounded-2xl border border-[#18221D] bg-[#0D1114] p-7 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          {step === "otp" ? (
            <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              <MailCheck className="h-4 w-4" />
            </span>
          ) : (
            <BuildGridLogo size="lg" showText={false} />
          )}
          <div>
            <h1 className="text-lg font-semibold text-zinc-100">
              {step === "otp" ? "Verify your email" : "Create your BuildGrid account"}
            </h1>
            <p className="text-xs text-zinc-400">
              {step === "otp"
                ? "Confirm inbox ownership to activate your workspace"
                : "Start solving curated repository challenges"}
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-4 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {infoMessage && (
          <div className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-300">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{infoMessage}</span>
          </div>
        )}

        {step === "form" ? (
          <>
            <a
              href={`${API_URL}/api/auth/google`}
              className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-[#18221D] bg-[#12181D] px-4 py-2.5 text-sm font-medium text-zinc-100 transition hover:border-emerald-500/50 hover:bg-[#16201B]"
            >
              Continue with Google
            </a>

            <div className="my-5 flex items-center gap-3 text-xs text-zinc-500">
              <div className="h-px flex-1 bg-[#18221D]" />
              <span>OR</span>
              <div className="h-px flex-1 bg-[#18221D]" />
            </div>

            <form onSubmit={(e) => void handleStartRegistration(e)} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300" htmlFor="name">
                  Display name
                </label>
                <input
                  id="name"
                  type="text"
                  required
                  minLength={2}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Uday Saini"
                  className="w-full rounded-lg border border-[#18221D] bg-[#07090B] px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none transition focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300" htmlFor="email">
                  Email
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-lg border border-[#18221D] bg-[#07090B] px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none transition focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-300" htmlFor="password">
                  Password (min 8 chars)
                </label>
                <input
                  id="password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-[#18221D] bg-[#07090B] px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none transition focus:border-emerald-500"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    Send Verification Code
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </form>
          </>
        ) : (
          <form onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-4">
            <div className="rounded-lg border border-[#18221D] bg-[#07090B] px-3.5 py-2.5 text-xs text-zinc-300">
              Enter the 6-digit code sent to{" "}
              <span className="font-mono text-emerald-400">{verifiedEmail}</span>. Code expires in{" "}
              {expiresMinutes} min.
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-300" htmlFor="otp">
                Verification code
              </label>
              <input
                id="otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                required
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="000000"
                className="w-full rounded-lg border border-[#18221D] bg-[#07090B] px-3 py-3 text-center font-mono text-2xl font-bold tracking-[0.45em] text-emerald-400 placeholder-zinc-700 outline-none transition focus:border-emerald-500"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || otpCode.length !== 6}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  Verify &amp; Create Account
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>

            <div className="flex items-center justify-between pt-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setStep("form");
                  setError(null);
                  setInfoMessage(null);
                }}
                className="inline-flex items-center gap-1 text-zinc-400 transition hover:text-zinc-200"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Change email
              </button>

              <button
                type="button"
                disabled={cooldownSec > 0 || resending}
                onClick={() => void handleResendOtp()}
                className="inline-flex items-center gap-1.5 font-medium text-emerald-400 transition hover:text-emerald-300 disabled:cursor-not-allowed disabled:text-zinc-500"
              >
                {resending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                {cooldownSec > 0 ? `Resend in ${cooldownSec}s` : "Resend code"}
              </button>
            </div>
          </form>
        )}

        <p className="mt-5 text-center text-xs text-zinc-400">
          Already registered?{" "}
          <Link href="/login" className="font-medium text-emerald-400 hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
