import "../src/config/env.js";
import { prisma } from "../src/lib/prisma.js";
import { seedLocalTemplate } from "../src/modules/repositories/repoImporter.service.js";

async function main() {
  const folder = process.argv[2] ?? "moviedb";
  const result = await seedLocalTemplate(folder, { publish: true });
  console.log("Seeded curated template:", result);
}

main()
  .catch((err) => {
    console.error("Failed to seed template:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
