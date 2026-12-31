import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    fileParallelism: false,
    testTimeout: 15000,
    hookTimeout: 30000,
    globalSetup: ["./test/helpers/globalSetup.js"],
    environmentMatchGlobs: [["**/*.test.jsx", "jsdom"]],
  },
});
