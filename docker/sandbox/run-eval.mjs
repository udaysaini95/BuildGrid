import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const TEMPLATE_DIR = process.env.BUILDGRID_TEMPLATE_DIR || "/template/moviedb";
const WORK_DIR = "/work/repo";

function normalizeSafe(rawPath) {
  if (!rawPath || rawPath.includes("\0")) return null;
  if (/^[a-zA-Z]:/.test(rawPath) || rawPath.startsWith("/") || rawPath.startsWith("\\")) {
    return null;
  }
  const segs = rawPath.replace(/\\/g, "/").split("/").filter(Boolean);
  if (segs.length === 0) return null;
  for (const s of segs) {
    if (s === "." || s === ".." || s === ".git" || s === "node_modules") return null;
  }
  return segs.join("/");
}

function globMatch(filePath, pattern) {
  const norm = pattern.replace(/\\/g, "/").replace(/^\/+/, "");
  let re = "^";
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    if (ch === "*") {
      if (norm[i + 1] === "*") {
        if (norm[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 2;
        } else {
          re += ".*";
          i += 1;
        }
      } else {
        re += "[^/]*";
      }
    } else if (ch === "?") {
      re += "[^/]";
    } else if (".+^${}()|[]\\".includes(ch)) {
      re += `\\${ch}`;
    } else {
      re += ch;
    }
  }
  return new RegExp(`${re}$`).test(filePath);
}

function isLocked(filePath, lockedPaths) {
  return lockedPaths.some((p) => globMatch(filePath, p));
}

function copyTemplateFile(relPath) {
  const src = path.join(TEMPLATE_DIR, relPath);
  const dst = path.join(WORK_DIR, relPath);
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

function walkLockedRestore(base, prefix, lockedPaths) {
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(base, entry.name);
    if (entry.isDirectory()) {
      walkLockedRestore(full, rel, lockedPaths);
    } else if (entry.isFile() && isLocked(rel, lockedPaths)) {
      copyTemplateFile(rel);
    }
  }
}

async function readStdinJson() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function copyDirWithoutNodeModules(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirWithoutNodeModules(src, dst);
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dst);
    }
  }
}

async function main() {
  const payload = await readStdinJson();
  const {
    modifiedFiles = {},
    deletedFiles = [],
    lockedPaths = ["test/**", "package.json", "package-lock.json", "buildgrid.json"],
    timeoutMs = 35000,
    resultNonce,
  } = payload;

  fs.rmSync(WORK_DIR, { recursive: true, force: true });
  fs.mkdirSync("/tmp/.vite-temp", { recursive: true });
  fs.mkdirSync("/tmp/.vite", { recursive: true });
  copyDirWithoutNodeModules(TEMPLATE_DIR, WORK_DIR);
  const templateNodeModules = path.join(TEMPLATE_DIR, "node_modules");
  const workNodeModules = path.join(WORK_DIR, "node_modules");
  if (fs.existsSync(templateNodeModules) && !fs.existsSync(workNodeModules)) {
    fs.symlinkSync(templateNodeModules, workNodeModules, "dir");
  }

  // Apply candidate deletes and edits/creations inside /work/repo
  for (const rawDel of deletedFiles) {
    const safe = normalizeSafe(rawDel);
    if (!safe || isLocked(safe, lockedPaths)) continue;
    const target = path.join(WORK_DIR, safe);
    if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
    }
  }

  for (const [rawPath, content] of Object.entries(modifiedFiles)) {
    const safe = normalizeSafe(rawPath);
    if (!safe || isLocked(safe, lockedPaths)) continue;
    const target = path.join(WORK_DIR, safe);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, String(content), "utf8");
  }

  // Force-restore all locked files from trusted baseline
  walkLockedRestore(TEMPLATE_DIR, "", lockedPaths);

  const reportPath = `/tmp/bg-report-${resultNonce}.json`;
  const vitestBin = path.join(WORK_DIR, "node_modules", ".bin", "vitest");

  let timedOut = false;
  const startMs = Date.now();

  const exitCode = await new Promise((resolve) => {
    const child = spawn(
      vitestBin,
      ["run", "--reporter=default", "--reporter=json", `--outputFile=${reportPath}`],
      {
        cwd: WORK_DIR,
        env: {
          PATH: process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
          HOME: "/tmp",
          NODE_ENV: "test",
          MONGOMS_SYSTEM_BINARY: process.env.MONGOMS_SYSTEM_BINARY || "/opt/mongodb-binaries/mongod",
          REDIS_SERVER_BIN: process.env.REDIS_SERVER_BIN || "/usr/bin/redis-server",
          NO_COLOR: "1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (d) => process.stdout.write(d));
    child.stderr.on("data", (d) => process.stderr.write(d));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(typeof code === "number" ? code : 1);
    });
  });

  const durationMs = Date.now() - startMs;
  let report = null;
  if (fs.existsSync(reportPath)) {
    try {
      report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    } catch {
      report = null;
    }
  }

  process.stdout.write(
    `\n===BG_RESULT_${resultNonce}===\n${JSON.stringify({
      exitCode,
      timedOut,
      durationMs,
      report,
    })}\n===BG_END_${resultNonce}===\n`
  );
}

main().catch((err) => {
  console.error("Evaluation harness error:", err);
  process.exit(1);
});
