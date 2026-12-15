import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Runs from the repo root so the tests of tools/ and adapters/ run here beside the API's own.
export default defineConfig({
  root: resolve(dirname(fileURLToPath(import.meta.url)), ".."),
  test: {
    include: [
      "api/src/**/*.test.ts",
      "api/testsupport/**/*.test.ts",
      "api/migrate/**/*.test.ts",
      "adapters/src/**/*.test.ts",
      "tools/**/*.test.ts",
    ],
    testTimeout: 30000,
  },
});
