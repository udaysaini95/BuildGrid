import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { env } from "../../config/env.js";
import { defaultPreviewOrchestrator, type PreviewOrchestrator } from "./previewManager.js";

const SLEEPING_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>BuildGrid Preview Sleeping</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #07090b;
        color: #e4e4e7;
        font-family: ui-sans-serif, system-ui, sans-serif;
      }
      .card {
        max-width: 420px;
        padding: 24px;
        border-radius: 14px;
        border: 1px solid #18221d;
        background: #0d1114;
        text-align: center;
      }
      h1 { margin: 0 0 8px; font-size: 16px; color: #10b981; }
      p { margin: 0; font-size: 13px; color: #a1a1aa; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Virtual Browser Sleeping</h1>
      <p>This preview container slept after inactivity or expired. Click <strong>Boot Virtual Browser</strong> inside BuildGrid to wake it with your latest saved edits.</p>
    </div>
  </body>
</html>`;

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function applyPreviewSecurityHeaders(res: ServerResponse): void {
  res.setHeader("Content-Security-Policy", `frame-ancestors ${env.WEB_URL}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
}

function injectBaseHrefIfHtml(body: Buffer, contentType: string | undefined, token: string): Buffer {
  if (!contentType || !contentType.toLowerCase().includes("text/html")) {
    return body;
  }
  const html = body.toString("utf8");
  if (/<base\s/i.test(html)) return body;
  const patched = html.replace(/<head>/i, `<head>\n    <base href="/p/${token}/" />`);
  return Buffer.from(patched, "utf8");
}

export function createPreviewProxyServer(
  orchestrator: PreviewOrchestrator = defaultPreviewOrchestrator
): http.Server {
  return http.createServer(async (req, res) => {
    try {
      applyPreviewSecurityHeaders(res);

      const urlStr = req.url ?? "/";
      if (urlStr === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, service: "buildgrid-preview-proxy" }));
        return;
      }

      const match = urlStr.match(/^\/p\/([^/?]+)(\/.*)?(\?.*)?$/);
      if (!match) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not found");
        return;
      }

      const token = match[1]!;
      const restPath = match[2];
      const queryPart = match[3] ?? "";

      // Enforce trailing slash on /p/<token> so relative assets & ./api/ URLs resolve under /p/<token>/
      if (!restPath) {
        res.writeHead(302, { Location: `/p/${token}/${queryPart}` });
        res.end();
        return;
      }

      const forwardUrl = `${restPath}${queryPart}`;
      const body =
        req.method && !["GET", "HEAD"].includes(req.method.toUpperCase())
          ? await readBody(req)
          : undefined;

      const upstream = await orchestrator.proxyHttpByToken(token, {
        method: req.method ?? "GET",
        url: forwardUrl,
        headers: req.headers,
        body,
      });

      if (!upstream) {
        res.writeHead(503, { "Content-Type": "text/html; charset=utf-8" });
        res.end(SLEEPING_HTML);
        return;
      }

      const finalBody = injectBaseHrefIfHtml(
        upstream.body,
        upstream.headers["content-type"],
        token
      );

      for (const [k, v] of Object.entries(upstream.headers)) {
        const lk = k.toLowerCase();
        if (lk === "set-cookie" || lk === "content-length" || lk === "x-frame-options") continue;
        res.setHeader(k, v);
      }
      res.setHeader("Content-Length", String(finalBody.length));
      res.writeHead(upstream.status);
      res.end(finalBody);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : "Preview proxy error",
        })
      );
    }
  });
}
