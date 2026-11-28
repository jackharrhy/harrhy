import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "app/assets/__tests__/**/*.test.ts",
      "scripts/**/__tests__/**/*.test.ts",
    ],
  },
});
