import { spawn } from "node:child_process";

const MAX_ORPHAN_AGE_MS = 90 * 1000;

export async function sweepOrphanContainers(): Promise<number> {
  const listOut = await new Promise<string>((resolve) => {
    const child = spawn(
      "docker",
      [
        "ps",
        "-a",
        "--filter",
        "label=buildgrid.eval=true",
        "--format",
        '{{.Names}}|{{.Label "buildgrid.createdAt"}}',
      ],
      { stdio: ["ignore", "pipe", "ignore"], shell: false }
    );
    let out = "";
    child.stdout.on("data", (d: Buffer) => {
      out += d.toString("utf8");
    });
    child.on("close", () => resolve(out));
    child.on("error", () => resolve(""));
  });

  const now = Date.now();
  const staleNames: string[] = [];

  for (const line of listOut.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [name, createdRaw] = trimmed.split("|");
    if (!name) continue;
    const createdAt = Number(createdRaw);
    if (!Number.isFinite(createdAt) || now - createdAt > MAX_ORPHAN_AGE_MS) {
      staleNames.push(name);
    }
  }

  if (staleNames.length === 0) return 0;

  await new Promise<void>((resolve) => {
    const rm = spawn("docker", ["rm", "-f", ...staleNames], {
      stdio: "ignore",
      shell: false,
    });
    rm.on("close", () => resolve());
    rm.on("error", () => resolve());
  });

  return staleNames.length;
}

export function startContainerReaper(intervalMs = 30000): () => void {
  const timer = setInterval(() => {
    void sweepOrphanContainers().then((removed) => {
      if (removed > 0) {
        console.log(`[reaper] Removed ${removed} stale sandbox container(s)`);
      }
    });
  }, intervalMs);

  return () => clearInterval(timer);
}
