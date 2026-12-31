import nodemailer, { type Transporter } from "nodemailer";
import { workerEnv } from "../env.js";

export interface OutboundEmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  unsubscribeUrl?: string;
}

export interface EmailProvider {
  readonly name: string;
  send(message: OutboundEmailMessage): Promise<{ messageId: string }>;
  close?(): Promise<void>;
}

/**
 * Thrown for permanent 4xx rejections (invalid address, hard suppression)
 * so BullMQ moves the job straight to DEAD_LETTER without pointless retries.
 */
export class PermanentEmailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentEmailError";
  }
}

/**
 * Thrown for transient network errors, 5xx errors, or provider 429 limits.
 */
export class TransientEmailError extends Error {
  public readonly isDailyQuota: boolean;

  constructor(message: string, isDailyQuota = false) {
    super(message);
    this.name = "TransientEmailError";
    this.isDailyQuota = isDailyQuota;
  }
}

export function createConsoleEmailProvider(): EmailProvider {
  return {
    name: "console",
    async send(msg) {
      const id = `console-${msg.idempotencyKey}`;
      console.log(
        `[email:console] to=${msg.to} subject=${JSON.stringify(msg.subject)} key=${msg.idempotencyKey}`
      );
      return { messageId: id };
    },
  };
}

export function createResendEmailProvider(
  apiKey: string = workerEnv.RESEND_API_KEY,
  from: string = workerEnv.EMAIL_FROM
): EmailProvider {
  return {
    name: "resend",
    async send(msg) {
      if (!apiKey) {
        throw new PermanentEmailError("RESEND_API_KEY is not configured");
      }

      const headers: Record<string, string> = {};
      if (msg.unsubscribeUrl) {
        headers["List-Unsubscribe"] = `<${msg.unsubscribeUrl}>`;
        headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
      }

      let res: Response;
      try {
        res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": msg.idempotencyKey,
          },
          body: JSON.stringify({
            from,
            to: [msg.to],
            subject: msg.subject,
            html: msg.html,
            text: msg.text,
            headers: Object.keys(headers).length > 0 ? headers : undefined,
          }),
        });
      } catch (err) {
        throw new TransientEmailError(
          err instanceof Error ? err.message : "Network failure calling Resend API"
        );
      }

      const rawText = await res.text();
      if (res.ok) {
        try {
          const parsed = JSON.parse(rawText) as { id?: string };
          return { messageId: parsed.id ?? `resend-${msg.idempotencyKey}` };
        } catch {
          return { messageId: `resend-${msg.idempotencyKey}` };
        }
      }

      if (res.status === 429 || res.status >= 500) {
        const lower = rawText.toLowerCase();
        const isDailyQuota = lower.includes("daily_quota") || lower.includes("daily limit");
        throw new TransientEmailError(
          `Resend ${res.status}: ${rawText.slice(0, 300)}`,
          isDailyQuota
        );
      }

      throw new PermanentEmailError(`Resend ${res.status}: ${rawText.slice(0, 300)}`);
    },
  };
}

export function createSmtpEmailProvider(): EmailProvider {
  if (!workerEnv.SMTP_HOST || !workerEnv.SMTP_USER || !workerEnv.SMTP_PASS) {
    throw new PermanentEmailError(
      "SMTP_HOST, SMTP_USER, and SMTP_PASS must be configured when EMAIL_PROVIDER=smtp"
    );
  }

  // Connection pooling reuses TLS sockets across broadcasts (critical for 300-400 user batches)
  const transporter: Transporter = nodemailer.createTransport({
    host: workerEnv.SMTP_HOST,
    port: workerEnv.SMTP_PORT,
    secure: workerEnv.SMTP_SECURE,
    pool: true,
    maxConnections: 5,
    maxMessages: 100,
    auth: {
      user: workerEnv.SMTP_USER,
      pass: workerEnv.SMTP_PASS,
    },
  });

  return {
    name: "smtp",
    async send(msg) {
      try {
        const info = await transporter.sendMail({
          from: workerEnv.EMAIL_FROM,
          to: msg.to,
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          headers: msg.unsubscribeUrl
            ? {
                "List-Unsubscribe": `<${msg.unsubscribeUrl}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              }
            : undefined,
        });
        return { messageId: info.messageId || `smtp-${msg.idempotencyKey}` };
      } catch (err) {
        const e = err as { responseCode?: number; code?: string; message?: string };
        const code = e.responseCode;
        const msgText = e.message ?? "SMTP delivery error";
        const lower = msgText.toLowerCase();
        const isQuotaOrRate =
          lower.includes("daily") ||
          lower.includes("quota") ||
          lower.includes("rate limit") ||
          lower.includes("too many");
        if (isQuotaOrRate) {
          throw new TransientEmailError(
            `SMTP quota/rate error: ${msgText.slice(0, 300)}`,
            lower.includes("daily") || lower.includes("quota")
          );
        }
        if (typeof code === "number" && code >= 500 && code < 600) {
          throw new PermanentEmailError(`SMTP ${code}: ${msgText.slice(0, 300)}`);
        }
        throw new TransientEmailError(`SMTP error: ${msgText.slice(0, 300)}`, false);
      }
    },
    async close() {
      transporter.close();
    },
  };
}

export function createConfiguredEmailProvider(): EmailProvider {
  if (workerEnv.EMAIL_PROVIDER === "resend") {
    return createResendEmailProvider();
  }
  if (workerEnv.EMAIL_PROVIDER === "smtp") {
    return createSmtpEmailProvider();
  }
  return createConsoleEmailProvider();
}
