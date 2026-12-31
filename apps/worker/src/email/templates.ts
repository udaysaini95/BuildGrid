import type {
  EmailOtpEmailPayload,
  NewAssessmentEmailPayload,
  WelcomeEmailPayload,
} from "@buildgrid/shared";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function wrapDarkEmailLayout(params: {
  preheader: string;
  heading: string;
  bodyHtml: string;
  ctaLabel: string;
  ctaUrl: string;
  footerHtml: string;
}): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(params.heading)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#09090b;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(params.preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#09090b;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#0e1014;border:1px solid #202328;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="padding:20px 28px;border-bottom:1px solid #1d2027;background-color:#13161b;">
                <span style="display:inline-block;width:10px;height:10px;border-radius:3px;background-color:#10b981;margin-right:8px;vertical-align:middle;"></span>
                <span style="font-size:15px;font-weight:700;letter-spacing:-0.02em;color:#f4f4f5;vertical-align:middle;">BuildGrid</span>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;font-weight:600;color:#fafafa;">${escapeHtml(params.heading)}</h1>
                <div style="font-size:14px;line-height:1.65;color:#a1a1aa;">
                  ${params.bodyHtml}
                </div>
                <div style="margin:24px 0 6px;">
                  <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;background-color:#10b981;color:#052e16;font-size:13px;font-weight:700;text-decoration:none;padding:11px 20px;border-radius:8px;">
                    ${escapeHtml(params.ctaLabel)} &rarr;
                  </a>
                </div>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 28px;border-top:1px solid #1d2027;background-color:#0a0c10;font-size:12px;line-height:1.5;color:#71717a;">
                ${params.footerHtml}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function renderWelcomeEmail(params: {
  payload: WelcomeEmailPayload;
  webUrl: string;
}): RenderedEmail {
  const name = params.payload.displayName.trim() || "Developer";
  const assessmentsUrl = `${params.webUrl.replace(/\/+$/, "")}/assessments`;
  const subject = `Welcome to BuildGrid, ${name}`;

  const bodyHtml = `
    <p style="margin:0 0 12px;">Hi <strong style="color:#f4f4f5;">${escapeHtml(name)}</strong> (<code style="color:#34d399;font-family:monospace;">@${escapeHtml(params.payload.handle)}</code>),</p>
    <p style="margin:0 0 12px;">Your BuildGrid workspace is ready. Jump into real multi-file backend &amp; full-stack repositories, debug production-style issues inside isolated Docker + MongoDB sandboxes, and use our guarded AI code navigator along the way.</p>
    <ul style="margin:12px 0 0;padding-left:18px;color:#d4d4d8;">
      <li>40-minute timed repository challenges (up to 3 attempts each)</li>
      <li>Live test output streaming &amp; isolated app preview browser</li>
      <li>AST + vector-indexed AI assistant that explains architecture without spoilers</li>
    </ul>
  `;

  const html = wrapDarkEmailLayout({
    preheader: "Your BuildGrid workspace is live — pick your first repository challenge.",
    heading: "Welcome to BuildGrid",
    bodyHtml,
    ctaLabel: "Browse Assessments",
    ctaUrl: assessmentsUrl,
    footerHtml:
      "You received this transactional welcome email because a BuildGrid account was created with your address.",
  });

  const text = [
    `Welcome to BuildGrid, ${name} (@${params.payload.handle})!`,
    "",
    "Your BuildGrid workspace is ready. Inspect real multi-file Express + MongoDB repositories, run tests in isolated Docker sandboxes, and learn with the guarded AI tutor.",
    "",
    `Browse assessments: ${assessmentsUrl}`,
  ].join("\n");

  return { subject, html, text };
}

export function renderNewAssessmentEmail(params: {
  payload: NewAssessmentEmailPayload;
  webUrl: string;
  unsubscribeUrl?: string;
}): RenderedEmail {
  const baseUrl = params.webUrl.replace(/\/+$/, "");
  const challengeUrl = `${baseUrl}/assessments/${encodeURIComponent(params.payload.slug)}`;
  const subject = `New Challenge on BuildGrid: ${params.payload.title}`;
  const tagsLine = params.payload.stackTags.join(" · ");

  const tagPills = params.payload.stackTags
    .slice(0, 6)
    .map(
      (tag) =>
        `<span style="display:inline-block;margin:0 6px 6px 0;padding:3px 9px;border:1px solid #22262e;background-color:#14171c;border-radius:6px;font-family:monospace;font-size:11px;color:#d4d4d8;">${escapeHtml(tag)}</span>`
    )
    .join("");

  const bodyHtml = `
    <p style="margin:0 0 10px;">
      <span style="display:inline-block;padding:2px 8px;border:1px solid rgba(16,185,129,0.35);background-color:rgba(16,185,129,0.12);border-radius:4px;font-family:monospace;font-size:11px;color:#34d399;">${escapeHtml(params.payload.difficulty)}</span>
    </p>
    <p style="margin:0 0 12px;"><strong style="color:#f4f4f5;font-size:16px;">${escapeHtml(params.payload.title)}</strong></p>
    <p style="margin:0 0 14px;">${escapeHtml(params.payload.description)}</p>
    <div style="margin:0 0 8px;">${tagPills}</div>
  `;

  const unsubHtml = params.unsubscribeUrl
    ? ` <a href="${escapeHtml(params.unsubscribeUrl)}" style="color:#34d399;text-decoration:underline;">Unsubscribe from new assessment emails</a>.`
    : "";

  const html = wrapDarkEmailLayout({
    preheader: `${params.payload.difficulty} repository challenge now live: ${params.payload.title}`,
    heading: "A new repository challenge is live",
    bodyHtml,
    ctaLabel: "Open Challenge",
    ctaUrl: challengeUrl,
    footerHtml: `You are receiving this because you opted in to new assessment alerts on BuildGrid.${unsubHtml}`,
  });

  const text = [
    `New BuildGrid Challenge [${params.payload.difficulty}]: ${params.payload.title}`,
    `Stack: ${tagsLine}`,
    "",
    params.payload.description,
    "",
    `Open challenge: ${challengeUrl}`,
    params.unsubscribeUrl ? `Unsubscribe: ${params.unsubscribeUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return { subject, html, text };
}

export function renderOtpEmail(params: {
  payload: EmailOtpEmailPayload;
  webUrl: string;
}): RenderedEmail {
  const name = params.payload.displayName.trim() || "Developer";
  const registerUrl = `${params.webUrl.replace(/\/+$/, "")}/register`;
  const subject = `${params.payload.code} is your BuildGrid verification code`;

  const bodyHtml = `
    <p style="margin:0 0 12px;">Hi <strong style="color:#f4f4f5;">${escapeHtml(name)}</strong>,</p>
    <p style="margin:0 0 16px;">Enter the 6-digit verification code below to finish creating your BuildGrid account:</p>
    <div style="margin:0 0 18px;padding:16px 20px;border:1px solid rgba(16,185,129,0.35);background-color:#13161b;border-radius:10px;text-align:center;">
      <span style="font-family:monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:#34d399;">${escapeHtml(params.payload.code)}</span>
    </div>
    <p style="margin:0;font-size:13px;color:#a1a1aa;">This code expires in <strong style="color:#f4f4f5;">${params.payload.expiresMinutes} minutes</strong> and can only be used once. If you did not request this signup, you can safely ignore this email.</p>
  `;

  const html = wrapDarkEmailLayout({
    preheader: `Your BuildGrid verification code is ${params.payload.code} (valid for ${params.payload.expiresMinutes} minutes).`,
    heading: "Verify your email address",
    bodyHtml,
    ctaLabel: "Return to BuildGrid",
    ctaUrl: registerUrl,
    footerHtml:
      "You received this security verification email because someone started creating a BuildGrid account with this address.",
  });

  const text = [
    `Hi ${name},`,
    "",
    `Your BuildGrid verification code is: ${params.payload.code}`,
    "",
    `This code expires in ${params.payload.expiresMinutes} minutes and can only be used once.`,
    "If you did not try to create a BuildGrid account, ignore this email.",
  ].join("\n");

  return { subject, html, text };
}
