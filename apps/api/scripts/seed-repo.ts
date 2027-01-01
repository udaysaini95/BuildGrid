import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { redis } from "../src/lib/redis.js";
import { indexRepositoryVersion } from "../src/modules/ai-tutor/repoIndexer.service.js";
import { captureFrontendPreviewSnapshot } from "../src/modules/repositories/previewSnapshot.js";
import { seedLocalTemplate } from "../src/modules/repositories/repoImporter.service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = path.resolve(__dirname, "../../../templates");

const PREFERRED_ORDER = [
  "moviedb",
  "ecommerce-cart",
  "social-feed",
  "booking-payments",
  "api-gateway",
];

async function seedOne(folder: string) {
  const result = await seedLocalTemplate(folder, { publish: true });
  await captureFrontendPreviewSnapshot(result.slug, `templates/${folder}`);
  const indexed = await indexRepositoryVersion(result.repositoryVersionId);
  console.log(`Seeded & indexed '${folder}':`, { ...result, ...indexed });
}

async function main() {
  const arg = process.argv[2] ?? "moviedb";
  if (arg === "all") {
    const entries = await fs.readdir(TEMPLATES_DIR, { withFileTypes: true });
    const folders = entries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort((a, b) => {
        const ia = PREFERRED_ORDER.indexOf(a);
        const ib = PREFERRED_ORDER.indexOf(b);
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) || a.localeCompare(b);
      });

    for (const folder of folders) {
      await seedOne(folder);
    }
    return;
  }

  await seedOne(arg);
}

main()
  .catch((err) => {
    console.error("Failed to seed template(s):", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await redis.quit().catch(() => {
      redis.disconnect();
    });
  });
