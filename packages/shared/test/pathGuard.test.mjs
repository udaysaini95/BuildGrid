import assert from "node:assert/strict";
import test from "node:test";
import {
  BuildGridManifestSchema,
  isPathCreatable,
  isPathLocked,
  normalizeRepoPath,
} from "../dist/index.js";

test("normalizeRepoPath rejects traversal, absolute, and forbidden paths", () => {
  assert.equal(normalizeRepoPath("../secret.txt"), null);
  assert.equal(normalizeRepoPath("backend/../../etc/passwd"), null);
  assert.equal(normalizeRepoPath("/etc/passwd"), null);
  assert.equal(normalizeRepoPath("C:\\Windows\\System32"), null);
  assert.equal(normalizeRepoPath(".git/config"), null);
  assert.equal(normalizeRepoPath("node_modules/express/index.js"), null);
  assert.equal(
    normalizeRepoPath("backend\\controllers\\movieController.js"),
    "backend/controllers/movieController.js"
  );
});

test("isPathLocked and isPathCreatable enforce lockedPaths & creatableRoots", () => {
  const locked = ["test/**", "package.json", "buildgrid.json"];
  const roots = ["backend/**"];

  assert.equal(isPathLocked("test/search.test.js", locked), true);
  assert.equal(isPathLocked("package.json", locked), true);
  assert.equal(isPathLocked("backend/controllers/movieController.js", locked), false);

  assert.equal(isPathCreatable("backend/services/helper.js", roots, locked), true);
  assert.equal(isPathCreatable("test/hack.test.js", roots, locked), false);
  assert.equal(isPathCreatable("README.md", roots, locked), false);
});

test("BuildGridManifestSchema validates variable test count (1..N)", () => {
  const parsed = BuildGridManifestSchema.parse({
    slug: "moviedb",
    title: "MovieDB Search",
    description: "Fix movie search queries and filters.",
    difficulty: "EASY",
    stackTags: ["Node.js", "Express", "MongoDB"],
    testCases: [
      { id: "t1", title: "Search by title", briefSummary: "Matches partial movie titles" },
      { id: "t2", title: "Filter by year", briefSummary: "Filters release year bounds" },
    ],
  });

  assert.equal(parsed.durationSeconds, 2400);
  assert.equal(parsed.maxAttempts, 3);
  assert.equal(parsed.testCases.length, 2);
});
