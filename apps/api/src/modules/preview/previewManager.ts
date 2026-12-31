import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import crypto from "node:crypto";
import readline from "node:readline";
import type { PreviewStatusPayload } from "@buildgrid/shared";
import { env } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { redis } from "../../lib/redis.js";

export interface PreviewHttpForwardRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body?: Buffer;
}

export interface PreviewHttpForwardResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

interface PendingCmd {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface PreviewHandle {
  sessionId: string;
  userId: string;
  containerName: string;
  token: string;
  initialRoute: string;
  status: "WAKING" | "RUNNING" | "SLEEPING" | "ERROR";
  lastSyncedRevision: number;
  idleTimeoutMs: number;
  idleExpiresAt: number;
  errorMessage: string | null;
  child: ChildProcessWithoutNullStreams;
  pending: Map<string, PendingCmd>;
  queue: Promise<void>;
  bootPromise?: Promise<void>;
}

const PREVIEW_IDLE_PREFIX = "bg:preview:session:";
const PREVIEW_TOKEN_PREFIX = "bg:preview:token:";

function forceRemoveDockerContainer(containerName: string): Promise<void> {
  return new Promise((resolve) => {
    const rm = spawn("docker", ["rm", "-f", containerName], {
      stdio: "ignore",
      shell: false,
    });
    rm.on("close", () => resolve());
    rm.on("error", () => resolve());
  });
}

function normalizeForwardHeaders(
  raw: Record<string, string | string[] | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!v) continue;
    const lk = k.toLowerCase();
    // Never forward main-site Cookie or Host headers into candidate container
    if (lk === "cookie" || lk === "host" || lk === "authorization" || lk === "connection") continue;
    out[lk] = Array.isArray(v) ? v.join(", ") : v;
  }
  return out;
}

export interface PreviewManagerOptions {
  idleTimeoutMs?: number;
  maxConcurrentGlobal?: number;
  publicBaseUrl?: string;
}

export class PreviewOrchestrator {
  private readonly handles = new Map<string, PreviewHandle>();
  private readonly tokenIndex = new Map<string, string>();
  private reaperTimer: NodeJS.Timeout | null = null;

  constructor(private readonly defaults: PreviewManagerOptions = {}) {}

  private getIdleTimeoutMs(override?: number): number {
    return override ?? this.defaults.idleTimeoutMs ?? env.PREVIEW_IDLE_TIMEOUT_SEC * 1000;
  }

  private getMaxConcurrentGlobal(): number {
    return this.defaults.maxConcurrentGlobal ?? env.PREVIEW_MAX_CONCURRENT_GLOBAL;
  }

  private getPublicBaseUrl(): string {
    return (this.defaults.publicBaseUrl ?? env.PREVIEW_PUBLIC_URL).replace(/\/+$/, "");
  }

  private buildStatusPayload(handle: PreviewHandle | undefined, initialRoute: string | null): PreviewStatusPayload {
    if (!handle || handle.status === "SLEEPING") {
      return {
        supported: Boolean(initialRoute !== null),
        status: "SLEEPING",
        previewToken: null,
        previewUrl: null,
        initialRoute,
        lastSyncedRevision: null,
        idleExpiresAt: null,
        idleSecondsRemaining: 0,
        errorMessage: null,
      };
    }

    const remainingMs = Math.max(0, handle.idleExpiresAt - Date.now());
    return {
      supported: true,
      status: handle.status,
      previewToken: handle.token,
      previewUrl: `${this.getPublicBaseUrl()}/p/${handle.token}/`,
      initialRoute: handle.initialRoute,
      lastSyncedRevision: handle.lastSyncedRevision,
      idleExpiresAt: new Date(handle.idleExpiresAt).toISOString(),
      idleSecondsRemaining: Math.ceil(remainingMs / 1000),
      errorMessage: handle.errorMessage,
    };
  }

  private async persistRedisLease(handle: PreviewHandle): Promise<void> {
    const ttlSec = Math.max(5, Math.ceil(handle.idleTimeoutMs / 1000));
    await Promise.all([
      redis.set(
        `${PREVIEW_IDLE_PREFIX}${handle.sessionId}`,
        JSON.stringify({
          containerName: handle.containerName,
          token: handle.token,
          userId: handle.userId,
          idleExpiresAt: handle.idleExpiresAt,
        }),
        "EX",
        ttlSec + 30
      ),
      redis.set(`${PREVIEW_TOKEN_PREFIX}${handle.token}`, handle.sessionId, "EX", ttlSec + 30),
    ]);
  }

  private async clearRedisLease(sessionId: string, token: string): Promise<void> {
    await Promise.all([
      redis.del(`${PREVIEW_IDLE_PREFIX}${sessionId}`),
      redis.del(`${PREVIEW_TOKEN_PREFIX}${token}`),
    ]);
  }

  private touchIdleLease(handle: PreviewHandle): void {
    handle.idleExpiresAt = Date.now() + handle.idleTimeoutMs;
    void this.persistRedisLease(handle).catch(() => {});
  }

  private sendCmd(
    handle: PreviewHandle,
    payload: Record<string, unknown>,
    timeoutMs = 15000
  ): Promise<Record<string, unknown>> {
    const exec = async (): Promise<Record<string, unknown>> => {
      if (handle.status === "SLEEPING") {
        throw new Error("Preview container is sleeping");
      }
      const id = crypto.randomBytes(6).toString("hex");
      return new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => {
          handle.pending.delete(id);
          reject(new Error(`Preview command ${String(payload.type)} timed out`));
        }, timeoutMs);

        handle.pending.set(id, { resolve, reject, timer });
        handle.child.stdin.write(`${JSON.stringify({ ...payload, id })}\n`, (err) => {
          if (err) {
            clearTimeout(timer);
            handle.pending.delete(id);
            reject(err);
          }
        });
      });
    };

    const next = handle.queue.then(exec, exec);
    handle.queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  getStatus(sessionId: string, initialRoute: string | null): PreviewStatusPayload {
    return this.buildStatusPayload(this.handles.get(sessionId), initialRoute);
  }

  async wakePreview(params: {
    sessionId: string;
    userId: string;
    baseImageRef: string;
    initialRoute: string;
    modifiedFiles: Record<string, string>;
    deletedFiles: string[];
    lockedPaths: string[];
    revision: number;
    idleTimeoutMs?: number;
  }): Promise<PreviewStatusPayload> {
    const existing = this.handles.get(params.sessionId);
    if (existing) {
      if (existing.bootPromise) {
        await existing.bootPromise;
      }
      const current = this.handles.get(params.sessionId);
      if (current && current.status === "RUNNING") {
        this.touchIdleLease(current);
        return this.buildStatusPayload(current, params.initialRoute);
      }
    }

    // Enforce <= 1 active preview per user by putting that user's prior session preview to sleep
    for (const [otherSessionId, h] of this.handles.entries()) {
      if (otherSessionId !== params.sessionId && h.userId === params.userId && h.status !== "SLEEPING") {
        await this.sleepPreview(otherSessionId);
      }
    }

    // Enforce global concurrency cap with 503 backpressure (NFR-SCAL-01)
    let activeCount = 0;
    for (const h of this.handles.values()) {
      if (h.status === "RUNNING" || h.status === "WAKING") activeCount += 1;
    }
    if (activeCount >= this.getMaxConcurrentGlobal()) {
      throw new AppError(
        503,
        "PREVIEW_CAPACITY_REACHED",
        "All preview sandbox slots are currently busy. Please retry shortly or sleep an unused preview."
      );
    }

    const token = crypto.randomBytes(16).toString("base64url");
    const containerName = `bg-prev-${params.sessionId.slice(0, 8)}-${crypto.randomBytes(3).toString("hex")}`;
    const idleTimeoutMs = this.getIdleTimeoutMs(params.idleTimeoutMs);

    const args = [
      "run",
      "-i",
      "--rm",
      "--name",
      containerName,
      "--label",
      "buildgrid.preview=true",
      "--label",
      `buildgrid.sessionId=${params.sessionId}`,
      "--user",
      "1000:1000",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--network=none",
      "--pids-limit=256",
      "--memory=1024m",
      "--cpus=1",
      "--read-only",
      "--tmpfs",
      "/work:rw,exec,nosuid,nodev,size=256m,uid=1000,gid=1000",
      "--tmpfs",
      "/tmp:rw,noexec,nosuid,size=512m,uid=1000,gid=1000",
      params.baseImageRef,
      "node",
      "/opt/buildgrid/preview-supervisor.mjs",
    ];

    const child = spawn("docker", args, {
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
    });

    const handle: PreviewHandle = {
      sessionId: params.sessionId,
      userId: params.userId,
      containerName,
      token,
      initialRoute: params.initialRoute,
      status: "WAKING",
      lastSyncedRevision: params.revision,
      idleTimeoutMs,
      idleExpiresAt: Date.now() + idleTimeoutMs,
      errorMessage: null,
      child,
      pending: new Map(),
      queue: Promise.resolve(),
    };

    this.handles.set(params.sessionId, handle);
    this.tokenIndex.set(token, params.sessionId);

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      try {
        const msg = JSON.parse(line) as Record<string, unknown>;
        const id = typeof msg.id === "string" ? msg.id : "";
        const pending = handle.pending.get(id);
        if (pending) {
          clearTimeout(pending.timer);
          handle.pending.delete(id);
          pending.resolve(msg);
        }
      } catch {
        // Ignore non-JSON stdout diagnostics
      }
    });

    let stderrTail = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderrTail = `${stderrTail}${chunk.toString("utf8")}`.slice(-2000);
    });

    child.on("close", (code) => {
      for (const p of handle.pending.values()) {
        clearTimeout(p.timer);
        p.reject(
          new Error(
            `Preview container exited (code ${String(code)})${stderrTail ? `: ${stderrTail.trim()}` : ""}`
          )
        );
      }
      handle.pending.clear();
      if (this.handles.get(params.sessionId) === handle) {
        this.handles.delete(params.sessionId);
        this.tokenIndex.delete(handle.token);
        void this.clearRedisLease(handle.sessionId, handle.token).catch(() => {});
      }
    });

    const bootPromise = (async () => {
      try {
        const initId = `init-${crypto.randomBytes(4).toString("hex")}`;
        const bootRes = await new Promise<Record<string, unknown>>((resolve, reject) => {
          const timer = setTimeout(() => {
            handle.pending.delete(initId);
            reject(new Error(`Preview container boot timed out (${stderrTail || "no output"})`));
          }, 30000);
          handle.pending.set(initId, { resolve, reject, timer });
          child.stdin.write(
            `${JSON.stringify({
              id: initId,
              type: "INIT",
              modifiedFiles: params.modifiedFiles,
              deletedFiles: params.deletedFiles,
              lockedPaths: params.lockedPaths,
            })}\n`
          );
        });

        if (!bootRes.ok) {
          throw new Error(String(bootRes.error ?? "Preview bootstrap failed"));
        }

        handle.status = "RUNNING";
        this.touchIdleLease(handle);
      } catch (err) {
        handle.status = "ERROR";
        handle.errorMessage = err instanceof Error ? err.message : "Failed to boot preview";
        await this.sleepPreview(params.sessionId);
        throw new AppError(502, "PREVIEW_BOOT_FAILED", handle.errorMessage);
      } finally {
        handle.bootPromise = undefined;
      }
    })();

    handle.bootPromise = bootPromise;
    await bootPromise;

    return this.buildStatusPayload(this.handles.get(params.sessionId), params.initialRoute);
  }

  async syncIfAwake(params: {
    sessionId: string;
    modifiedFiles: Record<string, string>;
    deletedFiles: string[];
    lockedPaths: string[];
    revision: number;
  }): Promise<boolean> {
    const handle = this.handles.get(params.sessionId);
    if (!handle || handle.status !== "RUNNING") return false;

    try {
      const res = await this.sendCmd(handle, {
        type: "SYNC",
        modifiedFiles: params.modifiedFiles,
        deletedFiles: params.deletedFiles,
        lockedPaths: params.lockedPaths,
      });
      if (res.ok) {
        handle.lastSyncedRevision = params.revision;
        this.touchIdleLease(handle);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async resetDb(sessionId: string): Promise<{ ok: boolean; idleExpiresAt: string }> {
    const handle = this.handles.get(sessionId);
    if (!handle || handle.status !== "RUNNING") {
      throw new AppError(409, "PREVIEW_SLEEPING", "Wake the Virtual Browser before resetting its database");
    }

    const res = await this.sendCmd(handle, { type: "RESET_DB" });
    if (!res.ok) {
      throw new AppError(500, "PREVIEW_RESET_FAILED", String(res.error ?? "Failed to reset sample DB"));
    }

    this.touchIdleLease(handle);
    return {
      ok: true,
      idleExpiresAt: new Date(handle.idleExpiresAt).toISOString(),
    };
  }

  async sleepPreview(sessionId: string): Promise<void> {
    const handle = this.handles.get(sessionId);
    if (!handle) return;

    handle.status = "SLEEPING";
    this.handles.delete(sessionId);
    this.tokenIndex.delete(handle.token);

    for (const p of handle.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("Preview put to sleep"));
    }
    handle.pending.clear();

    try {
      handle.child.kill("SIGKILL");
    } catch {
      // ignore
    }

    await forceRemoveDockerContainer(handle.containerName);
    await this.clearRedisLease(sessionId, handle.token).catch(() => {});
  }

  async proxyHttpByToken(
    token: string,
    req: PreviewHttpForwardRequest
  ): Promise<PreviewHttpForwardResponse | null> {
    const sessionId = this.tokenIndex.get(token);
    if (!sessionId) return null;
    const handle = this.handles.get(sessionId);
    if (!handle || handle.status !== "RUNNING") return null;

    this.touchIdleLease(handle);

    const res = await this.sendCmd(handle, {
      type: "HTTP",
      method: req.method,
      url: req.url,
      headers: normalizeForwardHeaders(req.headers),
      bodyBase64: req.body && req.body.length > 0 ? req.body.toString("base64") : undefined,
    });

    const status = typeof res.status === "number" ? res.status : 502;
    const headers = ((res.headers ?? {}) as Record<string, string>);
    const bodyBase64 = typeof res.bodyBase64 === "string" ? res.bodyBase64 : "";
    return {
      status,
      headers,
      body: Buffer.from(bodyBase64, "base64"),
    };
  }

  async sweepExpired(): Promise<number> {
    const now = Date.now();
    const toSleep: string[] = [];

    for (const [sessionId, h] of this.handles.entries()) {
      if (h.status === "RUNNING" && now >= h.idleExpiresAt) {
        toSleep.push(sessionId);
      }
    }

    // Also sleep previews whose assessment session is no longer ACTIVE
    if (this.handles.size > 0) {
      const sessions = await prisma.assessmentSession.findMany({
        where: { id: { in: Array.from(this.handles.keys()) } },
        select: { id: true, status: true },
      });
      for (const s of sessions) {
        if (s.status !== "ACTIVE" && !toSleep.includes(s.id)) {
          toSleep.push(s.id);
        }
      }
    }

    for (const id of toSleep) {
      await this.sleepPreview(id);
    }

    return toSleep.length;
  }

  startReaper(intervalMs = 5000): () => void {
    if (this.reaperTimer) clearInterval(this.reaperTimer);
    this.reaperTimer = setInterval(() => {
      void this.sweepExpired().catch(() => {});
    }, intervalMs);

    return () => {
      if (this.reaperTimer) {
        clearInterval(this.reaperTimer);
        this.reaperTimer = null;
      }
    };
  }

  async stopAll(): Promise<void> {
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
    const ids = Array.from(this.handles.keys());
    await Promise.all(ids.map((id) => this.sleepPreview(id)));
  }
}

export const defaultPreviewOrchestrator = new PreviewOrchestrator();
