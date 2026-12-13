import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: [
      "packages/**/*.test.ts",
      "packages/**/*.test.tsx",
      "apps/**/*.test.ts",
      "tests/qa/app-*.test.ts",
    ],
    maxWorkers: 3,
  },
});
