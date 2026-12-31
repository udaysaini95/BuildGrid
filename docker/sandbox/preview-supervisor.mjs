import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const TEMPLATE_DIR = process.env.BUILDGRID_TEMPLATE_DIR || "/template/moviedb";
const WORK_DIR = "/work/repo";
const INTERNAL_PORT = 3500;
const require = createRequire(path.join(TEMPLATE_DIR, "package.json"));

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

function syncWorkspace(modifiedFiles = {}, deletedFiles = [], lockedPaths = []) {
  fs.rmSync(WORK_DIR, { recursive: true, force: true });
  copyDirWithoutNodeModules(TEMPLATE_DIR, WORK_DIR);
  const templateNodeModules = path.join(TEMPLATE_DIR, "node_modules");
  const workNodeModules = path.join(WORK_DIR, "node_modules");
  if (fs.existsSync(templateNodeModules) && !fs.existsSync(workNodeModules)) {
    fs.symlinkSync(templateNodeModules, workNodeModules, "dir");
  }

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

  walkLockedRestore(TEMPLATE_DIR, "", lockedPaths);
}

let appChild = null;
let mongod = null;
let mongoUri = "";

async function waitForHealth(timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${INTERNAL_PORT}/__health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error("Preview Express app failed to respond on /__health");
}

async function restartAppChild(seedOnBoot) {
  if (appChild) {
    const old = appChild;
    appChild = null;
    old.kill("SIGKILL");
    await new Promise((r) => setTimeout(r, 80));
  }

  appChild = spawn("node", ["/opt/buildgrid/preview-app.mjs"], {
    cwd: WORK_DIR,
    env: {
      PATH: process.env.PATH || "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
      HOME: "/tmp",
      NODE_ENV: "development",
      PREVIEW_PORT: String(INTERNAL_PORT),
      BUILDGRID_TEMPLATE_DIR: TEMPLATE_DIR,
      MONGOMS_URI: mongoUri,
      SEED_ON_BOOT: seedOnBoot ? "1" : "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  appChild.stdout.on("data", (d) => process.stderr.write(d));
  appChild.stderr.on("data", (d) => process.stderr.write(d));
  await waitForHealth(15000);
}

function sendLine(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function main() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const iterator = rl[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done) process.exit(1);

  const init = JSON.parse(first.value);
  let hasMongo = false;
  try {
    require.resolve("mongodb-memory-server");
    hasMongo = true;
  } catch {
    hasMongo = false;
  }

  if (hasMongo) {
    const mmdb = require("mongodb-memory-server");
    const manifestPath = path.join(TEMPLATE_DIR, "buildgrid.json");
    let useReplSet = false;
    if (fs.existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        useReplSet = Array.isArray(manifest?.stackTags) && manifest.stackTags.includes("Transactions");
      } catch {
        useReplSet = false;
      }
    }
    const binaryOpts = process.env.MONGOMS_SYSTEM_BINARY
      ? { systemBinary: process.env.MONGOMS_SYSTEM_BINARY }
      : undefined;

    if (useReplSet && mmdb.MongoMemoryReplSet) {
      mongod = await mmdb.MongoMemoryReplSet.create({
        binary: binaryOpts,
        replSet: { count: 1, storageEngine: "wiredTiger" },
      });
    } else {
      mongod = await mmdb.MongoMemoryServer.create({
        binary: binaryOpts,
      });
    }
    mongoUri = mongod.getUri();
  }

  syncWorkspace(init.modifiedFiles, init.deletedFiles, init.lockedPaths || []);
  await restartAppChild(true);
  sendLine({ id: init.id || "init", ok: true });

  // Serialize command handling so sync/reset never race http requests cleanly
  for await (const line of iterator) {
    if (!line.trim()) continue;
    let req;
    try {
      req = JSON.parse(line);
      if (req.type === "PING") {
        sendLine({ id: req.id, ok: true });
      } else if (req.type === "SYNC") {
        syncWorkspace(req.modifiedFiles, req.deletedFiles, req.lockedPaths || []);
        await restartAppChild(false);
        sendLine({ id: req.id, ok: true });
      } else if (req.type === "RESET_DB") {
        const res = await fetch(`http://127.0.0.1:${INTERNAL_PORT}/__reset-db`, {
          method: "POST",
        });
        const body = await res.json();
        sendLine({ id: req.id, ok: res.ok, body });
      } else if (req.type === "HTTP") {
        const targetUrl = `http://127.0.0.1:${INTERNAL_PORT}${req.url}`;
        const headers = { ...(req.headers || {}) };
        delete headers.host;
        delete headers["content-length"];

        const initReq = {
          method: req.method || "GET",
          headers,
        };
        if (req.bodyBase64 && !["GET", "HEAD"].includes(initReq.method.toUpperCase())) {
          initReq.body = Buffer.from(req.bodyBase64, "base64");
        }

        const res = await fetch(targetUrl, initReq);
        const buf = Buffer.from(await res.arrayBuffer());
        const respHeaders = {};
        res.headers.forEach((v, k) => {
          if (!["transfer-encoding", "content-encoding", "connection"].includes(k.toLowerCase())) {
            respHeaders[k] = v;
          }
        });
        sendLine({
          id: req.id,
          ok: true,
          status: res.status,
          headers: respHeaders,
          bodyBase64: buf.toString("base64"),
        });
      }
    } catch (err) {
      sendLine({
        id: req?.id || "err",
        ok: false,
        status: 502,
        error: err instanceof Error ? err.message : "Supervisor error",
      });
    }
  }
  await shutdown();
}

const shutdown = async () => {
  if (appChild) appChild.kill("SIGKILL");
  if (mongod) await mongod.stop();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

main().catch((err) => {
  console.error("[preview-supervisor] fatal:", err);
  process.exit(1);
});
