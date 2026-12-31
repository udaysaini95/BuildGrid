import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    fileParallelism: false,
    globalSetup: ["./test/helpers/globalSetup.js"],
    environmentMatchGlobs: [["**/*.test.jsx", "jsdom"]],
  },
});
