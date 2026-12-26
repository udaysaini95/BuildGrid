import "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { indexRepositoryVersion } from "../src/modules/ai-tutor/repoIndexer.service.js";
import { seedLocalTemplate } from "../src/modules/repositories/repoImporter.service.js";

async function main() {
  const folder = process.argv[2] ?? "moviedb";
  const result = await seedLocalTemplate(folder, { publish: true });
  const indexed = await indexRepositoryVersion(result.repositoryVersionId);
  console.log("Seeded & indexed curated template:", { ...result, ...indexed });
}

main()
  .catch((err) => {
    console.error("Failed to seed template:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
