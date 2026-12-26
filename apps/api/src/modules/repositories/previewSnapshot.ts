import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTemplatePath } from "./templateLoader.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = path.resolve(__dirname, "../../../../../");
const PUBLIC_PREVIEWS_DIR = path.resolve(MONOREPO_ROOT, "apps/web/public/previews");
const STORAGE_PREVIEWS_DIR = path.resolve(MONOREPO_ROOT, "storage/previews");

const HTML_ENTRY_CANDIDATES = [
  "frontend/index.html",
  "client/index.html",
  "public/index.html",
  "index.html",
];

const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter((p): p is string => Boolean(p));

function isSafeSlug(slug: string): boolean {
  return /^[a-z0-9-]+$/.test(slug);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function hasStaticPublicPreview(slug: string): Promise<boolean> {
  if (!isSafeSlug(slug)) return false;
  return fileExists(path.join(PUBLIC_PREVIEWS_DIR, `${slug}.png`));
}

export async function readExistingPreviewPng(slug: string): Promise<Buffer | null> {
  if (!isSafeSlug(slug)) return null;
  for (const dir of [PUBLIC_PREVIEWS_DIR, STORAGE_PREVIEWS_DIR]) {
    const candidate = path.resolve(dir, `${slug}.png`);
    if (!candidate.startsWith(dir + path.sep)) continue;
    try {
      return await fs.readFile(candidate);
    } catch {
      // Check next directory
    }
  }
  return null;
}

async function findHeadlessBrowser(): Promise<string | null> {
  for (const candidate of BROWSER_CANDIDATES) {
    if (await fileExists(candidate)) return candidate;
  }
  return null;
}

async function findFrontendHtml(repoRoot: string): Promise<string | null> {
  for (const rel of HTML_ENTRY_CANDIDATES) {
    const full = path.join(repoRoot, rel);
    if (await fileExists(full)) return full;
  }
  return null;
}

function runBrowserScreenshot(
  browserPath: string,
  targetUrl: string,
  outputPngPath: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      browserPath,
      [
        "--headless",
        "--disable-gpu",
        "--no-sandbox",
        "--hide-scrollbars",
        "--window-size=1080,620",
        "--virtual-time-budget=1500",
        `--screenshot=${outputPngPath}`,
        targetUrl,
      ],
      { stdio: "ignore", shell: false }
    );

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Headless screenshot timeout"));
    }, 6000);

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Browser exited with code ${code}`));
    });
  });
}

/**
 * Best-effort PNG preview capture for repositories containing a static HTML entrypoint.
 * Never throws so repository imports stay resilient when headless Chrome is unavailable.
 */
export async function captureFrontendPreviewSnapshot(
  slug: string,
  templateDir: string
): Promise<string | null> {
  if (!isSafeSlug(slug)) return null;
  if (await hasStaticPublicPreview(slug)) return `/previews/${slug}.png`;

  const browser = await findHeadlessBrowser();
  if (!browser) return null;

  const repoRoot = resolveTemplatePath(templateDir);
  const htmlPath = await findFrontendHtml(repoRoot);
  if (!htmlPath) return null;

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "bg-preview-"));
  try {
    await fs.mkdir(STORAGE_PREVIEWS_DIR, { recursive: true });
    const outPng = path.join(STORAGE_PREVIEWS_DIR, `${slug}.png`);
    const fileUrl = `file:///${htmlPath.replace(/\\/g, "/")}`;
    await runBrowserScreenshot(browser, fileUrl, outPng);
    if (await fileExists(outPng)) {
      return outPng;
    }
    return null;
  } catch {
    return null;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Deterministic dark-mode SVG browser preview card rendered when an imported
 * repository does not have a captured PNG screenshot yet.
 */
export function renderFallbackPreviewSvg(params: {
  slug: string;
  title: string;
  stackTags: string[];
  hasPreviewSupport: boolean;
  tests: Array<{ title: string }>;
}): string {
  const title = escapeXml(params.title.slice(0, 46));
  const domain = escapeXml(`${params.slug}.buildgrid.local`);
  const tags = params.stackTags.slice(0, 4).map((t) => escapeXml(t.slice(0, 14)));
  const testTitles = params.tests.slice(0, 3).map((t) => escapeXml(t.title.slice(0, 44)));

  const cardsMarkup = (testTitles.length > 0 ? testTitles : ["Endpoint verification suite"])
    .map((label, idx) => {
      const y = 176 + idx * 84;
      const accent = idx === 0 ? "#10b981" : "#34d399";
      return `
  <rect x="250" y="${y}" width="510" height="68" rx="10" fill="#10141a" stroke="#1e242e" />
  <circle cx="276" cy="${y + 34}" r="11" fill="${accent}" fill-opacity="0.16" />
  <path d="M271 ${y + 34} L274.5 ${y + 37.5} L281.5 ${y + 30.5}" stroke="${accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none" />
  <text x="300" y="${y + 30}" fill="#e4e4e7" font-family="Inter,system-ui,sans-serif" font-size="14" font-weight="600">${label}</text>
  <text x="300" y="${y + 50}" fill="#71717a" font-family="ui-monospace,monospace" font-size="11">${params.hasPreviewSupport ? "Live App Route + API Assertion" : "Docker + Isolated Runtime Test"}</text>`;
    })
    .join("");

  const stackChips = tags
    .map((tag, idx) => {
      const y = 152 + idx * 38;
      return `
  <rect x="32" y="${y}" width="176" height="28" rx="6" fill="#13171f" stroke="#222834" />
  <circle cx="48" cy="${y + 14}" r="3.5" fill="#10b981" />
  <text x="60" y="${y + 18}" fill="#d4d4d8" font-family="ui-monospace,monospace" font-size="11.5">${tag}</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 480" fill="none">
  <rect width="800" height="480" fill="#080a0d" />
  <rect x="0" y="0" width="800" height="58" fill="#0f1217" />
  <line x1="0" y1="58" x2="800" y2="58" stroke="#1e242e" />
  <rect x="28" y="16" width="142" height="26" rx="6" fill="#10b981" fill-opacity="0.14" stroke="#10b981" stroke-opacity="0.35" />
  <text x="42" y="33" fill="#34d399" font-family="ui-monospace,monospace" font-size="12" font-weight="600">${domain.slice(0, 18)}</text>
  <rect x="190" y="16" width="440" height="26" rx="6" fill="#090b0f" stroke="#1e242e" />
  <text x="206" y="33" fill="#71717a" font-family="ui-monospace,monospace" font-size="11.5">https://${domain}</text>
  <rect x="650" y="16" width="122" height="26" rx="6" fill="#10b981" />
  <text x="676" y="33" fill="#052e16" font-family="Inter,system-ui,sans-serif" font-size="12" font-weight="700">Live Preview</text>

  <rect x="0" y="59" width="224" height="421" fill="#0b0d12" />
  <line x1="224" y1="59" x2="224" y2="480" stroke="#1e242e" />
  <text x="32" y="96" fill="#e4e4e7" font-family="Inter,system-ui,sans-serif" font-size="13" font-weight="600">Runtime Stack</text>
  <text x="32" y="124" fill="#71717a" font-family="ui-monospace,monospace" font-size="10.5" letter-spacing="1.2">DEPENDENCIES</text>
  ${stackChips}

  <text x="250" y="100" fill="#f4f4f5" font-family="Inter,system-ui,sans-serif" font-size="22" font-weight="700">${title}</text>
  <text x="250" y="126" fill="#94a3b8" font-family="Inter,system-ui,sans-serif" font-size="13">Isolated workspace preview &amp; automated verification surface</text>
  <line x1="250" y1="148" x2="760" y2="148" stroke="#1a2029" />
  ${cardsMarkup}
</svg>`;
}
